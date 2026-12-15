//! Keep capture independent of the network. CPAL's callback only downmixes
//! and enqueues samples. Resampling, WAV framing and live I/O run elsewhere.
use anyhow::{Context, Result, bail, ensure};
use cpal::{
    Device, FromSample, SampleFormat, SizedSample, Stream, StreamConfig,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};

pub const RATE: usize = 24_000;
pub const CHUNK: usize = 2_880; // 120 ms per message
pub const MAX_SAMPLES: usize = RATE * 60;

pub struct Microphone {
    pub samples: Receiver<Vec<f32>>,
    pub failed: Arc<AtomicBool>,
    pub rate: u32,
    _stream: Stream,
}

impl Microphone {
    pub fn open() -> Result<Self> {
        let device = cpal::default_host()
            .default_input_device()
            .context("No microphone found. Connect a microphone and try again.")?;
        let input = device
            .default_input_config()
            .context("Can't read microphone settings.")?;
        let config = input.config();
        ensure!(
            config.channels > 0 && config.sample_rate.0 > 0,
            "Invalid microphone configuration"
        );
        let (tx, samples) = mpsc::sync_channel(128);
        let failed = Arc::new(AtomicBool::new(false));
        let stream = match input.sample_format() {
            SampleFormat::F32 => build::<f32>,
            SampleFormat::F64 => build::<f64>,
            SampleFormat::I8 => build::<i8>,
            SampleFormat::I16 => build::<i16>,
            SampleFormat::I32 => build::<i32>,
            SampleFormat::I64 => build::<i64>,
            SampleFormat::U8 => build::<u8>,
            SampleFormat::U16 => build::<u16>,
            SampleFormat::U32 => build::<u32>,
            SampleFormat::U64 => build::<u64>,
            other => bail!("Unsupported microphone format {other}"),
        };
        let stream = stream(&device, &config, tx, failed.clone())
            .context("Can't open the microphone. Check microphone access in System Settings.")?;
        stream
            .play()
            .context("Could not start recording. Check microphone permission.")?;
        Ok(Self {
            samples,
            failed,
            rate: config.sample_rate.0,
            _stream: stream,
        })
    }
}

fn build<T: SizedSample>(
    device: &Device,
    config: &StreamConfig,
    tx: SyncSender<Vec<f32>>,
    failed: Arc<AtomicBool>,
) -> Result<Stream>
where
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let overflow = failed.clone();
    Ok(device.build_input_stream(
        config,
        move |samples: &[T], _| {
            let mono = samples
                .chunks_exact(channels)
                .map(|frame| {
                    frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / channels as f32
                })
                .collect();
            if tx.try_send(mono).is_err() {
                overflow.store(true, Ordering::Relaxed);
            }
        },
        move |_| failed.store(true, Ordering::Relaxed),
        None,
    )?)
}

/// Integer phase avoids drift and preserves fractional positions between
/// device callbacks, including 44.1 kHz and low-rate Bluetooth inputs.
pub struct Resampler {
    source_rate: u32,
    phase: u32,
    previous: Option<f32>,
}

impl Resampler {
    pub fn new(source_rate: u32) -> Self {
        Self {
            source_rate,
            phase: 0,
            previous: None,
        }
    }
    pub fn push(&mut self, data: &[f32], dest: &mut Vec<i16>) {
        for &sample in data {
            let Some(prev) = self.previous.replace(sample) else {
                dest.push(pcm(sample));
                self.phase = self.source_rate;
                continue;
            };
            while self.phase <= RATE as u32 {
                let fraction = self.phase as f32 / RATE as f32;
                dest.push(pcm(prev + (sample - prev) * fraction));
                self.phase += self.source_rate;
            }
            self.phase -= RATE as u32;
        }
    }
}

fn pcm(x: f32) -> i16 {
    (x * 32768.0).round() as i16 // Rust's float-to-integer cast saturates.
}

pub fn wav(samples: &[i16]) -> Vec<u8> {
    let bytes = (samples.len() * 2) as u32;
    let mut file = Vec::with_capacity(44 + bytes as usize);
    file.extend(b"RIFF");
    file.extend((36 + bytes).to_le_bytes());
    file.extend(b"WAVEfmt ");
    file.extend(16_u32.to_le_bytes()); // PCM fmt size
    file.extend(1_u16.to_le_bytes()); // linear PCM
    file.extend(1_u16.to_le_bytes()); // mono
    file.extend((RATE as u32).to_le_bytes());
    file.extend((RATE as u32 * 2).to_le_bytes());
    file.extend(2_u16.to_le_bytes());
    file.extend(16_u16.to_le_bytes());
    file.extend(b"data");
    file.extend(bytes.to_le_bytes());
    file.extend(samples.iter().flat_map(|sample| sample.to_le_bytes()));
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampling_is_independent_of_chunk_boundaries() {
        for rate in [16_000, 24_000, 44_100, 48_000] {
            let input: Vec<_> = (0..rate).map(|i| (i as f32 * 0.37).sin()).collect();
            let mut all = vec![];
            Resampler::new(rate).push(&input, &mut all);
            let mut streaming = Resampler::new(rate);
            let mut pieces = vec![];
            for part in input.chunks(127) {
                streaming.push(part, &mut pieces);
            }
            assert_eq!(all, pieces);
            assert!(all.len().abs_diff(RATE) <= 1);
        }
    }

    #[test]
    fn valid_mono_wav_header_and_saturating_pcm() {
        let bytes = wav(&[pcm(-2.0), pcm(0.0), pcm(1.0)]);
        assert_eq!(bytes.len(), 50);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[24..28], &24_000u32.to_le_bytes());
        assert_eq!(&bytes[40..44], &6u32.to_le_bytes());
        assert_eq!(&bytes[44..], &[0, 128, 0, 0, 255, 127]);
    }
}

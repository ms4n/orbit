import React, { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { getAuthHeaders, resolveOrbitUrl } from "../lib/auth";
import { haptics } from "../lib/haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { ImageLightbox, type LightboxImage } from "./ImageLightbox";

interface MarkdownViewProps {
  markdown: string;
  emptyPlaceholder?: string;
}

type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; content: string }
  | { type: "image"; alt: string; url: string }
  | { type: "checklist"; checked: boolean; text: string }
  | { type: "bullet"; text: string }
  | { type: "quote"; text: string }
  | { type: "paragraph"; text: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        buf.push(lines[i]!);
        i++;
      }
      i++;
      blocks.push({ type: "code", lang, content: buf.join("\n") });
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)$/.exec(trimmed);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] ?? "", url: imgMatch[2]! });
      i++;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({ type: "heading", level: headingMatch[1]!.length, text: headingMatch[2]! });
      i++;
      continue;
    }

    const checkMatch = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (checkMatch) {
      blocks.push({
        type: "checklist",
        checked: checkMatch[1]!.toLowerCase() === "x",
        text: checkMatch[2]!,
      });
      i++;
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      blocks.push({ type: "bullet", text: bulletMatch[1]! });
      i++;
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      blocks.push({ type: "quote", text: quoteMatch[1]! });
      i++;
      continue;
    }

    blocks.push({ type: "paragraph", text: trimmed });
    i++;
  }

  return blocks;
}

function InlineText({ text, color, linkColor, codeBg }: { text: string; color: string; linkColor: string; codeBg: string }) {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <Text key={key++} style={{ fontWeight: "700", color }}>
          {token.slice(2, -2)}
        </Text>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <Text
          key={key++}
          style={{
            fontFamily: "Courier",
            fontSize: 13,
            backgroundColor: codeBg,
            color,
          }}
        >
          {` ${token.slice(1, -1)} `}
        </Text>
      );
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const href = linkMatch[2]!;
        parts.push(
          <Text
            key={key++}
            style={{ color: linkColor, textDecorationLine: "underline" }}
            onPress={() => {
              const target = href.startsWith("/") ? resolveOrbitUrl(href) : href;
              Linking.openURL(target).catch(() => {});
            }}
          >
            {linkMatch[1]}
          </Text>
        );
      } else {
        parts.push(token);
      }
    }
    last = match.index + token.length;
  }

  if (last < text.length) parts.push(text.slice(last));
  return <Text style={[styles.bodyText, { color }]}>{parts}</Text>;
}

export function MarkdownView({ markdown, emptyPlaceholder = "No notes yet." }: MarkdownViewProps) {
  const { theme } = useOrbitTheme();
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);
  const trimmed = markdown.trim();

  if (!trimmed) {
    return <Text style={[styles.empty, { color: theme.textTertiary }]}>{emptyPlaceholder}</Text>;
  }

  const blocks = parseBlocks(trimmed);
  const authHeaders = getAuthHeaders();

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const size = block.level === 1 ? 19 : block.level === 2 ? 16 : 15;
          return (
            <Text
              key={index}
              style={[styles.heading, { fontSize: size, color: theme.textPrimary }]}
            >
              {block.text}
            </Text>
          );
        }

        if (block.type === "code") {
          return (
            <View
              key={index}
              style={[
                styles.codeBox,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              {block.lang ? (
                <Text style={[styles.codeLang, { color: theme.textTertiary }]}>{block.lang}</Text>
              ) : null}
              <Text selectable style={[styles.codeText, { color: theme.textPrimary }]}>
                {block.content}
              </Text>
            </View>
          );
        }

        if (block.type === "image") {
          const uri = resolveOrbitUrl(block.url);
          const isPrivateOrbit =
            block.url.startsWith("/api/v1/reports/files/") ||
            block.url.startsWith("/api/v1/attachments/");
          return (
            <Pressable
              key={index}
              onPress={() => {
                haptics.light();
                setLightbox({
                  uri,
                  headers: isPrivateOrbit ? authHeaders : undefined,
                  caption: block.alt || undefined,
                });
              }}
              style={[styles.imageWrap, { borderColor: theme.borderHairline }]}
            >
              <Image
                source={{ uri, headers: isPrivateOrbit ? authHeaders : undefined }}
                style={styles.image}
                contentFit="contain"
              />
              {block.alt ? (
                <Text style={[styles.caption, { color: theme.textSecondary }]}>{block.alt}</Text>
              ) : null}
            </Pressable>
          );
        }

        if (block.type === "checklist") {
          return (
            <View key={index} style={styles.listRow}>
              <Ionicons
                name={block.checked ? "checkbox" : "square-outline"}
                size={16}
                color={block.checked ? theme.statusSuccess : theme.textSecondary}
                style={styles.listIcon}
              />
              <View style={styles.flex1}>
                <InlineText
                  text={block.text}
                  color={block.checked ? theme.textSecondary : theme.textPrimary}
                  linkColor={theme.focusRing}
                  codeBg={theme.bgHover}
                />
              </View>
            </View>
          );
        }

        if (block.type === "bullet") {
          return (
            <View key={index} style={styles.listRow}>
              <Text style={[styles.bulletDot, { color: theme.textSecondary }]}>•</Text>
              <View style={styles.flex1}>
                <InlineText
                  text={block.text}
                  color={theme.textPrimary}
                  linkColor={theme.focusRing}
                  codeBg={theme.bgHover}
                />
              </View>
            </View>
          );
        }

        if (block.type === "quote") {
          return (
            <View
              key={index}
              style={[styles.quote, { borderLeftColor: theme.borderStrong, backgroundColor: theme.bgHover }]}
            >
              <InlineText
                text={block.text}
                color={theme.textSecondary}
                linkColor={theme.focusRing}
                codeBg={theme.bgActive}
              />
            </View>
          );
        }

        return (
          <InlineText
            key={index}
            text={block.text}
            color={theme.textPrimary}
            linkColor={theme.focusRing}
            codeBg={theme.bgHover}
          />
        );
      })}
      <ImageLightbox image={lightbox} onClose={() => setLightbox(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  empty: {
    fontSize: 14,
    fontStyle: "italic",
  },
  heading: {
    fontWeight: "700",
    letterSpacing: -0.25,
    marginTop: 4,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 22,
  },
  codeBox: {
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 4,
  },
  codeLang: {
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  codeText: {
    fontFamily: "Courier",
    fontSize: 13,
    lineHeight: 19,
  },
  imageWrap: {
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.2)",
  },
  image: {
    width: "100%",
    height: 220,
  },
  caption: {
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  listIcon: {
    marginTop: 3,
  },
  bulletDot: {
    fontSize: 16,
    lineHeight: 22,
    width: 14,
    textAlign: "center",
  },
  flex1: {
    flex: 1,
  },
  quote: {
    borderLeftWidth: 3,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
  },
});

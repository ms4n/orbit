/**
 * A flag on <body> while a board card is dragged or is still landing (drop
 * animation and the lane's glide onto its column). Gestures that would fight
 * the drag, such as the edge swipe that opens the phone menu or the column
 * snap haptic, stand down while it is set.
 */
export function setCardDragging(on: boolean) {
  if (on) document.body.dataset.orbitDragging = "1";
  else delete document.body.dataset.orbitDragging;
}

export function isCardDragging(): boolean {
  return document.body.dataset.orbitDragging === "1";
}

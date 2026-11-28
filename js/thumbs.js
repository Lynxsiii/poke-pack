/**
 * The small card scan to show, or the full one where the small ones aren't served.
 *
 * The live site doesn't upload the "-sm.webp" thumbnails (Cloudflare's file cap; see
 * scripts/prepare-cf-assets.mjs), and the Worker answers a "-sm.webp" request with the full
 * scan. So there the thumbnail and the full scan are the same picture under two names, and
 * a page that shows a card small and then large (a pack: the face is warmed, dealt, then
 * turned) downloaded it twice. Off the dev server, every small face uses the full scan's
 * own name: one download, one cache entry.
 */
const SERVES_THUMBS = typeof location !== "undefined" && /^(127\.0\.0\.1|localhost)$/.test(location.hostname);

export function smallSrc(card) {
  if (!card) return "";
  return (SERVES_THUMBS && card.imageSmall) || card.image || card.imageSmall || "";
}

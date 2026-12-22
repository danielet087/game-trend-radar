// The share of the current hour's biggest channel on 開台選題's 現在 line.

// The 現在 line adds 「最大一台占 X%」 when most of the hour's viewers are on
// one channel: from half of at least 100 viewers on two channels or more
// (one channel always has them all, and a few viewers say little).
export const LARGEST_SHARE = Object.freeze({ share: 0.5, viewers: 100, channels: 2 });

/** The current hour's biggest channel as a share of the region's viewers, or null below LARGEST_SHARE. */
export function largestShare(view) {
  const viewers = view?.viewer_count, largest = view?.largest_stream_viewer_count;
  if (!(viewers >= LARGEST_SHARE.viewers) || !(view.streamer_count >= LARGEST_SHARE.channels) || !Number.isSafeInteger(largest) || largest > viewers) return null;
  const share = largest / viewers;
  return share >= LARGEST_SHARE.share ? share : null;
}

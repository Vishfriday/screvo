/**
 * Limits for the beta build.
 *
 * The APK goes to beta users while the AI behind each video is still paid for
 * per use, so each install can make a fixed number of videos. The count is of
 * videos ever created on this install — deleting one does not give it back,
 * or the limit would not limit anything. The sample projects Screvo ships with
 * do not count.
 *
 * Raise or drop the limit here; set it to Infinity to turn it off.
 */
export const BETA_VIDEO_LIMIT: number = 3;

export function videosLeft(created: number): number {
  return Math.max(0, BETA_VIDEO_LIMIT - created);
}

export const BETA_LIMIT_MESSAGE = `You've made all ${BETA_VIDEO_LIMIT} videos this beta allows. Your videos are still here to edit and export.`;

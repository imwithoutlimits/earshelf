/** Small intentional breath between passages; longer only when the listener requested quiet. */
export const passageGapMs = (silence: boolean): number => silence ? 650 : 180;

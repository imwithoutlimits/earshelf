/** What the person is using, read from the browser's User-Agent. Only broad families are kept: no versions, nothing that identifies one device. */
export interface DeviceInfo { device: 'mobile' | 'tablet' | 'desktop' | 'other'; os: string; browser: string }

export function parseUserAgent(ua: unknown): DeviceInfo {
  const s = typeof ua === 'string' ? ua : '';
  if (!s) return { device: 'other', os: 'Unknown', browser: 'Unknown' };
  const ios = /iPhone|iPod/.test(s), ipad = /iPad/.test(s) || (/Macintosh/.test(s) && /Mobile\//.test(s));
  const android = /Android/.test(s);
  const os = ios || ipad ? 'iOS' : android ? 'Android' : /Windows/.test(s) ? 'Windows' : /CrOS/.test(s) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux|X11/.test(s) ? 'Linux' : 'Other';
  const tablet = ipad || (android && !/Mobile/.test(s)) || /Tablet/.test(s);
  const mobile = !tablet && (ios || (android && /Mobile/.test(s)) || /Mobile/.test(s));
  const device = tablet ? 'tablet' : mobile ? 'mobile' : os === 'Other' ? 'other' : 'desktop';
  // Order matters: most browsers also say "Chrome" and "Safari".
  const browser = /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Edg(e|A|iOS)?\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\/|FxiOS/.test(s) ? 'Firefox'
    : /CriOS|Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /okhttp|node|curl|python/i.test(s) ? 'Other' : 'Other';
  return { device, os, browser };
}

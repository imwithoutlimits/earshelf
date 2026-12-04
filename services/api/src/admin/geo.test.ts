import test from 'node:test';
import assert from 'node:assert/strict';
import { countryFromTimezone, countryName, countryOf } from './geo.ts';
import { parseUserAgent } from './ua.ts';

test('timezone to country, and unknowns stay unknown', () => {
  assert.equal(countryFromTimezone('Africa/Lagos'), 'NG'); assert.equal(countryFromTimezone('America/New_York'), 'US'); assert.equal(countryFromTimezone('Asia/Calcutta'), 'IN');
  for (const t of ['UTC', 'Etc/GMT+3', '', 'Not/AZone', undefined, 42]) assert.equal(countryFromTimezone(t), '');
});
test('the network header wins when it is a real country; the profile timezone is the fallback', () => {
  assert.deepEqual(countryOf({ 'cf-ipcountry': 'gb' }, 'Africa/Lagos'), { code: 'GB', source: 'network' });
  assert.deepEqual(countryOf({ 'cf-ipcountry': 'XX' }, 'Africa/Lagos'), { code: 'NG', source: 'timezone' });
  assert.deepEqual(countryOf({ 'cf-ipcountry': 'T1' }, 'UTC'), { code: '', source: '' });
  assert.deepEqual(countryOf({}, undefined), { code: '', source: '' });
});
test('country names', () => { assert.equal(countryName('NG'), 'Nigeria'); assert.equal(countryName(''), 'Unknown'); });

test('devices, systems and browsers are told apart', () => {
  const cases: Array<[string, string, string, string]> = [
    ['Mozilla/5.0 (Linux; Android 13; SM-A346B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36', 'mobile', 'Android', 'Chrome'],
    ['Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-A346B) AppleWebKit/537.36 SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36', 'mobile', 'Android', 'Samsung Internet'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1', 'mobile', 'iOS', 'Safari'],
    ['Mozilla/5.0 (iPad; CPU OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1', 'tablet', 'iOS', 'Chrome'],
    ['Mozilla/5.0 (Linux; Android 12; SM-T500) AppleWebKit/537.36 Chrome/120.0 Safari/537.36', 'tablet', 'Android', 'Chrome'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0', 'desktop', 'Windows', 'Edge'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15', 'desktop', 'macOS', 'Safari'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'desktop', 'Linux', 'Firefox'],
  ];
  for (const [ua, device, os, browser] of cases) assert.deepEqual(parseUserAgent(ua), { device, os, browser }, ua);
  assert.deepEqual(parseUserAgent(undefined), { device: 'other', os: 'Unknown', browser: 'Unknown' });
});

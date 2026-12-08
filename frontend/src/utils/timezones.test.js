import { zonesForCountry, timeZoneOptions, zoneForCountry } from './timezones';

describe('time zones by country', () => {
  test('lists a country\'s zones', () => {
    expect(zonesForCountry('gb')).toEqual(['Europe/London']);
    expect(zonesForCountry('IN')).toEqual(['Asia/Kolkata']);
    expect(zonesForCountry('US')).toEqual(expect.arrayContaining(['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles']));
    expect(zonesForCountry('')).toEqual([]);
  });
  test('the dropdown narrows to the chosen country and keeps a saved zone', () => {
    const de = timeZoneOptions('', 'DE').map((z) => z.id);
    expect(de).toContain('Europe/Berlin');
    expect(de).not.toContain('America/New_York');
    expect(timeZoneOptions('Asia/Tokyo', 'DE').map((z) => z.id)).toContain('Asia/Tokyo');
    expect(timeZoneOptions('', '').length).toBeGreaterThan(300);
  });
  test('changing the country picks a zone of that country', () => {
    expect(zoneForCountry('IN', 'America/New_York')).toBe('Asia/Kolkata');
    expect(zoneForCountry('US', 'America/Denver')).toBe('America/Denver');
    expect(zoneForCountry('AU', 'Europe/London')).toBe('Australia/Sydney');
    expect(zoneForCountry('', 'Europe/London')).toBe('Europe/London');
  });
});

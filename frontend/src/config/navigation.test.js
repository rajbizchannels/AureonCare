// Settings layout: Access Control holds user management and how people join and sign in;
// billing, payments and agreements have their own section; nothing was dropped on the way.
// navigation.js pulls in modules (jspdf) that expect TextEncoder, which jsdom lacks.
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder = global.TextEncoder || TextEncoder;
global.TextDecoder = global.TextDecoder || TextDecoder;
const { getNavigation } = require('./navigation');
const { ADMIN_TABS } = require('../constants/adminConstants');

const settings = () => getNavigation({}).find((g) => (g.sections || []).some((s) => s.id === 'settings.access'));
const section = (id) => settings().sections.find((s) => s.id === id);
const ids = (id) => section(id).items.map((i) => i.id);

test('Access Control: users, roles, then team access & security', () => {
  expect(ids('settings.access')).toEqual(['settings.users', 'settings.roles', 'settings.teamAccess']);
  expect(section('settings.access').items[2].tab).toBe(ADMIN_TABS.TEAM_ACCESS);
});

test('billing and agreements moved out of Access Control into their own section', () => {
  expect(ids('settings.billing')).toEqual(['settings.plans', 'settings.cardPayments', 'settings.dpa', 'settings.baa']);
});

test('every admin tab is still reachable from Settings', () => {
  const tabs = new Set(settings().sections.flatMap((s) => s.items).map((i) => i.tab).filter(Boolean));
  for (const tab of Object.values(ADMIN_TABS)) expect(tabs.has(tab)).toBe(true);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PANEL_ROLES,
  PANEL_ROLE_WORKSPACES,
  panelEmail,
  panelPassword,
  panelPhone,
} from './seed-panel-roles.mjs';

test('panel seed covers every auth role exactly once', () => {
  assert.deepEqual(
    [...PANEL_ROLES].sort(),
    [
      'admin',
      'caregiver',
      'doctor',
      'patient',
      'pharmacist',
      'super_admin',
      'support',
    ],
  );
  assert.equal(new Set(PANEL_ROLES).size, PANEL_ROLES.length);
});

test('synthetic emails and phones are unique and valid', () => {
  const runTag = 'unit-test-run';
  const emails = PANEL_ROLES.map((role) => panelEmail(role, runTag));
  const phones = PANEL_ROLES.map(() => panelPhone());

  assert.equal(new Set(emails).size, PANEL_ROLES.length);
  assert.equal(new Set(phones).size, PANEL_ROLES.length);
  for (const email of emails) {
    assert.match(email, /^[^\s@]+@yara-qa\.example\.com$/);
  }
  for (const phone of phones) {
    assert.match(phone, /^\+[1-9]\d{1,14}$/);
    assert.ok(phone.startsWith('+999'));
  }
});

test('panel passwords are random and long enough for QA use', () => {
  const first = panelPassword();
  const second = panelPassword();
  assert.ok(first.length >= 12);
  assert.ok(second.length >= 12);
  assert.notEqual(first, second);
});

test('workspace map covers every role and keeps mobile-only roles out of panel', () => {
  for (const role of PANEL_ROLES) {
    assert.ok(Array.isArray(PANEL_ROLE_WORKSPACES[role]));
  }
  assert.deepEqual(PANEL_ROLE_WORKSPACES.patient, []);
  assert.deepEqual(PANEL_ROLE_WORKSPACES.caregiver, []);
  assert.deepEqual(PANEL_ROLE_WORKSPACES.super_admin, [
    'admin',
    'support',
    'pharmacy',
    'doctor',
  ]);
});

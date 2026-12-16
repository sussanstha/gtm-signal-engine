// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeRow, planCompanyWrite, shouldCreateTask } = require('../src/sync-logic');
const example = require('../examples/clay-row.example.json');

test('cleans the domain and normalises grade, email and apply method', () => {
  const r = normalizeRow(example);
  assert.equal(r.domain, 'example.com');
  assert.equal(r.grade, 'B');
  assert.equal(r.contact.email, 'alex.doe@example.com');
  assert.equal(r.company.apply_method, 'link');
});

test('accepts the row wrapped as a webhook body, a payload string or a "JSON Output" column', () => {
  const direct = normalizeRow(example);
  assert.deepEqual(normalizeRow({ body: example }), direct);
  assert.deepEqual(normalizeRow({ payload: JSON.stringify(example) }), direct);
  assert.deepEqual(normalizeRow({ 'JSON Output': JSON.stringify(example) }), direct);
});

test('rejects a row without a domain', () => {
  assert.throws(() => normalizeRow({ ...example, domain: '' }), /no domain/);
});

test('drops the opening line unless QC marked it ok', () => {
  const r = normalizeRow({ ...example, line_qa: 'skip' });
  assert.equal(r.contact.first_line, '');
});

test('a row without an email creates no contact', () => {
  const r = normalizeRow({ ...example, email: '' });
  assert.equal(r.contact, null);
  assert.equal(r.hasEmail, false);
});

test('a new domain is created with every non-empty field', () => {
  const { company } = normalizeRow(example);
  const plan = planCompanyWrite(company, undefined);
  assert.equal(plan.action, 'create');
  assert.equal(plan.properties.fit_grade, 'B');
});

test('sending the same row again changes nothing', () => {
  const { company } = normalizeRow(example);
  const found = { id: '1', properties: { ...company } };
  const plan = planCompanyWrite(company, found);
  assert.equal(plan.action, 'unchanged');
  assert.deepEqual(plan.properties, {});
});

test('only changed signal fields are written; a hand-edited name is kept', () => {
  const { company } = normalizeRow(example);
  const found = { id: '1', properties: { ...company, name: 'Example Labs GmbH', fit_score: '4', post_age_days: '' } };
  const plan = planCompanyWrite(company, found);
  assert.equal(plan.action, 'update');
  assert.deepEqual(plan.properties, { fit_score: '6', post_age_days: '10' });
});

test('an Apply task is created only for new A or B companies', () => {
  assert.equal(shouldCreateTask('create', 'B'), true);
  assert.equal(shouldCreateTask('create', 'C'), false);
  assert.equal(shouldCreateTask('update', 'A'), false);
  assert.equal(shouldCreateTask('unchanged', 'B'), false);
});

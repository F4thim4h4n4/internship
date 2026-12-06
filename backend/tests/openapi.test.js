'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { invokeApp } = require('./helpers/invokeApp');

describe('TASK-BE-020: Swagger/OpenAPI documentation endpoints', () => {
  it('serves OpenAPI 3.0.3 JSON spec at /api-docs.json and Swagger UI at /api-docs/', async () => {
    const app = createApp({ disableRateLimit: true });

    const jsonRes = await invokeApp(app, {
      method: 'GET',
      url: '/api-docs.json',
    });
    assert.equal(jsonRes.status, 200);
    assert.equal(jsonRes.body.openapi, '3.0.3');
    assert.ok(jsonRes.body.paths['/auth/login']);
    assert.ok(jsonRes.body.paths['/complaints']);
    assert.ok(jsonRes.body.paths['/feedback']);
    assert.ok(jsonRes.body.paths['/attendance/punch']);
    assert.ok(jsonRes.body.paths['/admin/departments']);
    assert.ok(jsonRes.body.paths['/notifications']);

    const uiRes = await invokeApp(app, {
      method: 'GET',
      url: '/api-docs/',
    });
    assert.equal(uiRes.status, 200);
    assert.match(uiRes.text, /Swagger UI/i);
  });
});

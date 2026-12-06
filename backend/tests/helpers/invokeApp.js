'use strict';

/**
 * @file backend/tests/helpers/invokeApp.js
 * @description Socket-free in-memory Express request dispatcher for deterministic,
 * sandbox-safe integration testing without binding TCP ports.
 */

const { Readable, PassThrough } = require('node:stream');
const EventEmitter = require('node:events');

/**
 * Dispatches a synthetic HTTP request through an Express `app` instance.
 *
 * @param {Function} app - Express application
 * @param {Object} options
 * @param {string} [options.method='GET']
 * @param {string} [options.url='/']
 * @param {Object} [options.headers={}]
 * @param {Object|string} [options.body]
 * @param {string} [options.remoteAddress='127.0.0.1']
 * @returns {Promise<{ status: number, headers: Object, text: string, body: any }>}
 */
function invokeApp(app, options = {}) {
  const {
    method = 'GET',
    url = '/',
    headers = {},
    body,
    remoteAddress = '127.0.0.1',
  } = options;

  return new Promise((resolve, reject) => {
    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[k.toLowerCase()] = v;
    }

    let rawBody = null;
    if (body !== undefined && body !== null) {
      rawBody = typeof body === 'string' ? body : JSON.stringify(body);
      if (!normalizedHeaders['content-type']) {
        normalizedHeaders['content-type'] = 'application/json';
      }
      normalizedHeaders['content-length'] = String(Buffer.byteLength(rawBody));
    }

    const req = new Readable({
      read() {
        if (rawBody !== null) {
          this.push(Buffer.from(rawBody));
          rawBody = null;
        }
        this.push(null);
      },
    });

    const mockSocket = new PassThrough();
    mockSocket.remoteAddress = remoteAddress;
    mockSocket.encrypted = false;

    req.method = method.toUpperCase();
    req.url = url;
    req.originalUrl = url;
    req.headers = normalizedHeaders;
    req.socket = mockSocket;
    req.connection = mockSocket;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const res = new EventEmitter();
    res.statusCode = 200;
    res.statusMessage = 'OK';
    res.headersSent = false;
    res.locals = Object.create(null);
    const resHeaders = {};
    const chunks = [];
    let isEnded = false;

    Object.defineProperty(res, 'writableEnded', {
      get: () => isEnded,
      configurable: true,
    });

    res.setHeader = (name, value) => {
      resHeaders[String(name).toLowerCase()] = value;
      return res;
    };
    res.getHeader = (name) => resHeaders[String(name).toLowerCase()];
    res.getHeaders = () => ({ ...resHeaders });
    res.hasHeader = (name) =>
      Object.prototype.hasOwnProperty.call(resHeaders, String(name).toLowerCase());
    res.removeHeader = (name) => {
      delete resHeaders[String(name).toLowerCase()];
    };
    res.writeHead = (statusCode, statusMessage, hdrs) => {
      res.statusCode = statusCode;
      const headerObj = typeof statusMessage === 'object' ? statusMessage : hdrs;
      if (headerObj) {
        for (const [k, v] of Object.entries(headerObj)) {
          res.setHeader(k, v);
        }
      }
      res.headersSent = true;
      return res;
    };
    res.write = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return true;
    };
    res.end = (chunk) => {
      if (isEnded) {
        return res;
      }
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      res.headersSent = true;
      isEnded = true;
      const text = Buffer.concat(chunks).toString('utf8');
      let parsedBody = text;
      const contentType = resHeaders['content-type'] || '';
      if (text && contentType.includes('application/json')) {
        try {
          parsedBody = JSON.parse(text);
        } catch {
          parsedBody = text;
        }
      }
      res.emit('finish');
      resolve({
        status: res.statusCode,
        headers: resHeaders,
        text,
        body: parsedBody,
      });
    };

    try {
      app(req, res, (err) => {
        if (err) {
          reject(err);
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { invokeApp };

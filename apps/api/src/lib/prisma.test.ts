import { describe, expect, it } from 'vitest';
import { mariadbPoolConfig } from './prisma.js';

const config = (url: string) =>
  mariadbPoolConfig({ DATABASE_URL: url, DATABASE_CONNECTION_LIMIT: 5 });

describe('mariadbPoolConfig', () => {
  it('reads the connection settings from DATABASE_URL', () => {
    expect(config('mysql://lms%40app:p%23ss@127.0.0.1:3307/lms_dev')).toMatchObject({
      host: '127.0.0.1',
      port: 3307,
      user: 'lms@app',
      password: 'p#ss',
      database: 'lms_dev',
      connectionLimit: 5,
    });
    expect(config('mysql://lms:pw@localhost/lms_dev').port).toBe(3306);
  });

  it('fetches the RSA key for caching_sha2_password only from MySQL on this machine', () => {
    for (const host of ['127.0.0.1', 'localhost', 'LOCALHOST', '[::1]']) {
      expect(config(`mysql://lms:pw@${host}:3306/lms`).allowPublicKeyRetrieval, host).toBe(true);
    }
    for (const host of ['db.example.com', '10.0.0.5', '[2001:db8::1]']) {
      expect(config(`mysql://lms:pw@${host}:3306/lms`).allowPublicKeyRetrieval, host).toBe(false);
    }
  });
});

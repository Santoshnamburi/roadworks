import * as init from './001_init.js';
import type { Knex } from 'knex';

export interface Migration {
  name: string;
  up: (knex: Knex) => Promise<void>;
  down?: (knex: Knex) => Promise<void>;
}

export const migrations: Migration[] = [
  { name: init.name, up: init.up, down: init.down },
];

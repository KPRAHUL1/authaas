import 'reflect-metadata';
import { createApp } from './app.factory.js';
import { ENV, type Env } from './config/env.js';

const app = await createApp();
await app.listen(app.get<Env>(ENV).API_PORT);

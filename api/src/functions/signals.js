import { app } from '@azure/functions';
import { routes } from '../routes.js';

for (const { name, ...options } of routes) app.http(name, { authLevel: 'anonymous', ...options });

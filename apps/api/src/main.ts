import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { mkdirSync } from 'fs';
import { ApiModule } from './app.module';
import { config } from './config';

async function bootstrap() {
  mkdirSync(config.uploadDir, { recursive: true });
  const app = await NestFactory.create(ApiModule);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000' });
  app.enableShutdownHooks();
  await app.listen(3001);
}
bootstrap();

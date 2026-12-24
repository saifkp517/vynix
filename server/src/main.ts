import 'dotenv/config'; // must run before AppModule import — some modules read process.env at module-load time
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { corsOrigins } from './cors-origins';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // nginx runs on the same machine: take the visitor's address from its
  // X-Forwarded-For header, so account rate limits are per visitor.
  app.set('trust proxy', 'loopback');

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // On a deploy or Ctrl+C, GameGateway saves the running matches first.
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 4000);
}
bootstrap();

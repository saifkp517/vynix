import 'dotenv/config'; // must run before AppModule import — RedisModule reads process.env at module-load time
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { corsOrigins } from './cors-origins';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    allowedHeaders: ['Content-Type'],
  });

  await app.listen(process.env.PORT ?? 4000);
}
bootstrap();

import { Module } from '@nestjs/common';
import { ForYouController } from './controllers/for-you.controller';
import { ForYouService } from './services/for-you.service';

@Module({
  controllers: [ForYouController],
  providers: [ForYouService],
  exports: [ForYouService],
})
export class ForYouModule {}

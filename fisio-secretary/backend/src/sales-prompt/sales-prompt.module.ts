import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SalesPrompt } from '../common/entities/sales-prompt.entity';
import { WhatsappConfig } from '../common/entities/whatsapp-config.entity';
import { MediaModule } from '../media/media.module';
import { SalesPromptAdminController, SalesPromptController } from './sales-prompt.controller';
import { SalesPromptService } from './sales-prompt.service';

@Module({
  imports: [TypeOrmModule.forFeature([SalesPrompt, WhatsappConfig]), MediaModule],
  controllers: [SalesPromptController, SalesPromptAdminController],
  providers: [SalesPromptService],
})
export class SalesPromptModule {}

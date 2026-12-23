import { ApiProperty } from '@nestjs/swagger';
import { ForumTopic } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class UpdateQuestionTopicDto {
  @ApiProperty({ enum: ForumTopic, example: ForumTopic.KAYGI })
  @IsEnum(ForumTopic, { message: 'Geçerli bir konu seçin' })
  topic: ForumTopic;
}

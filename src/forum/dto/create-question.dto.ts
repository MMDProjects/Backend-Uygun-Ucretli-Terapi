import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ForumTopic } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateQuestionDto {
  @ApiProperty({
    example: 'Anksiyete atakları nasıl yönetilir?',
    minLength: 5,
    maxLength: 200,
  })
  @IsString()
  @MinLength(5)
  @MaxLength(200)
  title: string;

  @ApiProperty({
    example: 'Uzun zamandır panik atak yaşıyorum...',
    minLength: 20,
  })
  @IsString()
  @MinLength(20)
  content: string;

  // Formda zorunlu; konu göndermeyen eski istemciler için burada isteğe bağlı.
  @ApiPropertyOptional({ enum: ForumTopic, example: ForumTopic.KAYGI })
  @IsOptional()
  @IsEnum(ForumTopic, { message: 'Geçerli bir konu seçin' })
  topic?: ForumTopic;
}

import { IsBoolean } from 'class-validator';

export class NotificationMuteDto {
  @IsBoolean()
  muted: boolean;
}

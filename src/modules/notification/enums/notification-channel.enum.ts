export enum NotificationChannel {
  PUSH = 'push',
  SMS = 'sms',
  EMAIL = 'email',
  IN_APP = 'in_app', // For notifications stored in the DB and shown in the app
  AI_VOICE_CALL = 'ai_voice_call', // AI Voice Call outbound notification & companion escalation
}

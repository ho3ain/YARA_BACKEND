"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationRoutingService = void 0;
const common_1 = require("@nestjs/common");
const notification_entity_1 = require("src/entities/notification/notification.entity");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
let NotificationRoutingService = class NotificationRoutingService {
    /**
     * بررسی می‌کند که آیا یک نوتیفیکیشن با توجه به ترجیحات و اولویت اجازه ارسال دارد یا خیر
     */
    shouldDispatch(pref, channel, priority, type) {
        // ۱. چک کردن لایه اول: آیا کانال کلاً غیرفعال است؟
        if (channel === notification_channel_enum_1.NotificationChannel.EMAIL && !pref.email_enabled)
            return false;
        if (channel === notification_channel_enum_1.NotificationChannel.PUSH && !pref.push_enabled)
            return false;
        if (channel === notification_channel_enum_1.NotificationChannel.SMS && !pref.sms_enabled)
            return false;
        // ۲. چک کردن لایه دوم: اولویت‌های حساس (Urgent همیشه باید برود مگر اینکه کاربر بلاک کرده باشد)
        if (priority === notification_entity_1.NotificationPriority.URGENT)
            return true;
        // ۳. چک کردن لایه سوم: Quiet Hours (می‌توان بعداً اینجا اضافه کرد)
        // const isQuietHour = this.checkQuietHours(pref);
        // if (isQuietHour && priority !== NotificationPriority.URGENT) return false;
        return true;
    }
};
exports.NotificationRoutingService = NotificationRoutingService;
exports.NotificationRoutingService = NotificationRoutingService = __decorate([
    (0, common_1.Injectable)()
], NotificationRoutingService);

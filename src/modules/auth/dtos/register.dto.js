"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RegisterDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
class RegisterDto {
}
exports.RegisterDto = RegisterDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'User email address (unique)',
        example: 'patient@example.com',
        format: 'email',
    }),
    (0, class_validator_1.IsEmail)(),
    __metadata("design:type", String)
], RegisterDto.prototype, "email", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'User phone number (E.164 format recommended)',
        example: '+989123456789',
        pattern: '^\\+[1-9]\\d{1,14}$',
    }),
    (0, class_validator_1.IsNotEmpty)({ message: 'شماره تماس الزامی است' }),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RegisterDto.prototype, "phone_number", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'User password. Must be at least 8 characters and contain at least one uppercase letter, one lowercase letter, one digit, and one special character.',
        example: 'P@ssw0rd!',
        format: 'password',
        minLength: 8,
    }),
    (0, class_validator_1.IsNotEmpty)({ message: 'پسورد الزامی است' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(8, { message: 'رمز عبور باید حداقل 8 کاراکتر باشد' }),
    (0, class_validator_1.Matches)(/[A-Z]/, { message: 'رمز عبور باید حاوی یک حرف بزرگ باشد' }),
    (0, class_validator_1.Matches)(/[a-z]/, { message: 'رمز عبور باید حاوی یک حرف کوچک باشد' }),
    (0, class_validator_1.Matches)(/[0-9]/, { message: 'رمز عبور باید حاوی یک عدد باشد' }),
    (0, class_validator_1.Matches)(/[\W_]/, { message: 'رمز عبور باید حاوی کاراکتر خاص باشد' }),
    __metadata("design:type", String)
], RegisterDto.prototype, "password", void 0);

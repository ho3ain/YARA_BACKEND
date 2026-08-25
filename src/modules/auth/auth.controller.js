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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthController = void 0;
const common_1 = require("@nestjs/common");
const swagger_1 = require("@nestjs/swagger");
const auth_service_1 = require("./auth.service");
const register_dto_1 = require("./dtos/register.dto");
const login_dto_1 = require("./dtos/login.dto");
const refresh_token_dto_1 = require("./dtos/refresh-token.dto");
const accept_terms_dto_1 = require("./dtos/accept-terms.dto");
const update_user_dto_1 = require("./dtos/update-user.dto");
const jwt_access_guard_1 = require("./guards/jwt-access.guard");
const jwt_refresh_guard_1 = require("./guards/jwt-refresh.guard");
const user_decorator_1 = require("./decorators/user.decorator");
let AuthController = class AuthController {
    constructor(service) {
        this.service = service;
    }
    registerPatient(dto) {
        return this.service.registerPatient(dto);
    }
    registerPharmacist(dto) {
        return this.service.registerPharmacist(dto);
    }
    async login(dto, req) {
        const user = await this.service.validateUser(dto.email, dto.password);
        if (!user) {
            throw new common_1.UnauthorizedException('Invalid credentials');
        }
        return this.service.login(user, req.ip ?? '', req.headers['user-agent'] ?? '');
    }
    async refresh(dto, req) {
        return this.service.refreshToken(dto.refresh_token, req.ip ?? '', req.headers['user-agent'] ?? '');
    }
    async me(actor) {
        const user = await this.service.getUserById(actor.user_id);
        return {
            user_id: user.user_id,
            email: user.email,
            role: actor.role,
            onboarding_completed: user.onboarding_completed,
            preferred_language: user.preferred_language,
        };
    }
    async acceptTerms(user, dto) {
        if (!dto.termsVersion) {
            throw new common_1.UnauthorizedException('Terms version is required.');
        }
        return this.service.acceptTerms(user.user_id, dto.termsVersion);
    }
    async updateUserProfile(user, dto) {
        if (dto.preferred_language !== undefined) {
            await this.service.updateUserLanguage(user.user_id, dto.preferred_language);
        }
        return { message: 'User profile updated successfully.' };
    }
    async updateOnboardingStatus(user, dto) {
        return this.service.updateOnboardingStatus(user.user_id, dto.completed);
    }
    logout(dto) {
        return this.service.logout(dto.refresh_token);
    }
};
exports.AuthController = AuthController;
__decorate([
    (0, common_1.Post)('register/patient'),
    (0, common_1.HttpCode)(201),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "registerPatient", null);
__decorate([
    (0, common_1.Post)('register/pharmacist'),
    (0, common_1.HttpCode)(201),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [register_dto_1.RegisterDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "registerPharmacist", null);
__decorate([
    (0, common_1.Post)('login'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [login_dto_1.LoginDto, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "login", null);
__decorate([
    (0, common_1.UseGuards)(jwt_refresh_guard_1.JwtRefreshGuard),
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)('refresh'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [refresh_token_dto_1.RefreshTokenDto, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "refresh", null);
__decorate([
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Get)('me'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "me", null);
__decorate([
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)('accept-terms'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accept_terms_dto_1.AcceptTermsDto]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "acceptTerms", null);
__decorate([
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Patch)('profile'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_user_dto_1.UpdateUserDto]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "updateUserProfile", null);
__decorate([
    (0, common_1.UseGuards)(jwt_access_guard_1.JwtAccessGuard),
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Patch)('onboarding-status'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, user_decorator_1.AuthUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "updateOnboardingStatus", null);
__decorate([
    (0, swagger_1.ApiBearerAuth)('bearer'),
    (0, common_1.Post)('logout'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [refresh_token_dto_1.RefreshTokenDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "logout", null);
exports.AuthController = AuthController = __decorate([
    (0, swagger_1.ApiTags)('auth'),
    (0, common_1.Controller)('auth'),
    __metadata("design:paramtypes", [auth_service_1.AuthService])
], AuthController);

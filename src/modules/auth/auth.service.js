"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const crypto = __importStar(require("crypto"));
const bcrypt = __importStar(require("bcrypt"));
const jwt_1 = require("@nestjs/jwt");
const user_session_entity_1 = require("../../entities/auth/user-session.entity");
const user_verification_token_entity_1 = require("../../entities/auth/user-verification-token.entity");
const user_entity_1 = require("../../entities/auth/user.entity");
const user_role_enum_1 = require("./enums/user-role.enum");
let AuthService = class AuthService {
    constructor(users, sessions, verificationTokens, jwt) {
        this.users = users;
        this.sessions = sessions;
        this.verificationTokens = verificationTokens;
        this.jwt = jwt;
    }
    getJwtSecret(name) {
        const value = process.env[name];
        if (!value) {
            throw new common_1.InternalServerErrorException(`${name} is not defined in environment variables`);
        }
        return value;
    }
    getCanonicalRole(role) {
        const normalized = (0, user_role_enum_1.normalizeUserRole)(role);
        if (!normalized) {
            throw new common_1.UnauthorizedException('Invalid user role');
        }
        return normalized;
    }
    async getUserById(userId) {
        const user = await this.users.findOne({ where: { user_id: userId } });
        if (!user)
            throw new common_1.UnauthorizedException('User not found');
        return user;
    }
    async registerPatient(data) {
        const existing = await this.users.findOne({
            where: [{ email: data.email }, { phone_number: data.phone_number }],
        });
        if (existing) {
            throw new common_1.UnauthorizedException('Email or phone number already in use');
        }
        const salt = crypto.randomBytes(16).toString('hex');
        const password_hash = await bcrypt.hash(data.password + salt, 12);
        const user = this.users.create({
            email: data.email,
            phone_number: data.phone_number,
            password_hash,
            salt,
            role: user_role_enum_1.UserRole.PATIENT,
            preferred_language: data.preferred_language ?? null,
            onboarding_completed: false,
            terms_accepted_at: null,
            terms_version: null,
        });
        await this.users.save(user);
        return {
            userId: user.user_id,
            message: 'Patient account created successfully.',
        };
    }
    async registerPharmacist(data) {
        const existing = await this.users.findOne({
            where: [{ email: data.email }, { phone_number: data.phone_number }],
        });
        if (existing) {
            throw new common_1.UnauthorizedException('Email or phone number already in use');
        }
        const salt = crypto.randomBytes(16).toString('hex');
        const password_hash = await bcrypt.hash(data.password + salt, 12);
        const user = this.users.create({
            email: data.email,
            phone_number: data.phone_number,
            password_hash,
            salt,
            role: user_role_enum_1.UserRole.PHARMACIST,
        });
        await this.users.save(user);
        return { message: 'Pharmacist account created successfully.' };
    }
    async validateUser(email, password) {
        const user = await this.users.findOne({
            where: { email },
        });
        if (!user) {
            throw new common_1.UnauthorizedException('Invalid email or password');
        }
        if (!user.password_hash || !user.salt) {
            throw new common_1.InternalServerErrorException('User hash or salt missing');
        }
        const isValid = await bcrypt.compare(password + user.salt, user.password_hash);
        if (!isValid) {
            throw new common_1.UnauthorizedException('Invalid email or password');
        }
        return user;
    }
    async login(user, ip, device) {
        const accessSecret = this.getJwtSecret('JWT_ACCESS_SECRET');
        const refreshSecret = this.getJwtSecret('JWT_REFRESH_SECRET');
        const payload = {
            sub: user.user_id,
            role: this.getCanonicalRole(user.role),
        };
        const access_token = this.jwt.sign(payload, {
            secret: accessSecret,
            expiresIn: '15m',
        });
        const refresh_token = this.jwt.sign(payload, {
            secret: refreshSecret,
            expiresIn: '30d',
        });
        const session = this.sessions.create({
            user_id: user.user_id,
            refresh_token,
            ip_address: ip,
            device_info: device,
        });
        await this.sessions.save(session);
        return {
            access_token,
            refresh_token,
            onboarding_completed: user.onboarding_completed,
            preferred_language: user.preferred_language,
        };
    }
    async refreshToken(refresh_token, ip, device) {
        const session = await this.sessions.findOne({
            where: { refresh_token },
        });
        if (!session) {
            throw new common_1.UnauthorizedException('Invalid refresh token');
        }
        const refreshSecret = this.getJwtSecret('JWT_REFRESH_SECRET');
        const accessSecret = this.getJwtSecret('JWT_ACCESS_SECRET');
        let decoded;
        try {
            decoded = this.jwt.verify(refresh_token, {
                secret: refreshSecret,
            });
        }
        catch {
            await this.sessions.delete({ refresh_token });
            throw new common_1.UnauthorizedException('Invalid or expired refresh token');
        }
        const user = await this.users.findOne({
            where: { user_id: decoded.sub },
        });
        if (!user) {
            await this.sessions.delete({ refresh_token });
            throw new common_1.UnauthorizedException('Invalid refresh token (user not found)');
        }
        await this.sessions.delete({ refresh_token });
        const new_refresh_token = this.jwt.sign({ sub: user.user_id, role: this.getCanonicalRole(user.role) }, { secret: refreshSecret, expiresIn: '30d' });
        await this.sessions.save(this.sessions.create({
            user_id: user.user_id,
            refresh_token: new_refresh_token,
            ip_address: session.ip_address ?? ip,
            device_info: session.device_info ?? device,
        }));
        const access_token = this.jwt.sign({ sub: user.user_id, role: this.getCanonicalRole(user.role) }, { secret: accessSecret, expiresIn: '15m' });
        return {
            access_token,
            refresh_token: new_refresh_token,
            onboarding_completed: user.onboarding_completed,
            preferred_language: user.preferred_language,
        };
    }
    async logout(refresh_token) {
        const result = await this.sessions.delete({ refresh_token });
        if (result.affected === 0) {
            throw new common_1.UnauthorizedException('Refresh token not found or already logged out');
        }
        return {
            message: 'Logged out successfully',
        };
    }
    async acceptTerms(userId, termsVersion) {
        const user = await this.users.findOne({ where: { user_id: userId } });
        if (!user) {
            throw new common_1.UnauthorizedException('User not found');
        }
        user.terms_accepted_at = new Date();
        user.terms_version = termsVersion;
        await this.users.save(user);
        return { message: 'Terms accepted successfully.' };
    }
    async updateOnboardingStatus(userId, completed) {
        const user = await this.users.findOne({ where: { user_id: userId } });
        if (!user) {
            throw new common_1.UnauthorizedException('User not found');
        }
        user.onboarding_completed = completed;
        await this.users.save(user);
        return { message: 'Onboarding status updated successfully.' };
    }
    async updateUserLanguage(userId, language) {
        const user = await this.users.findOne({ where: { user_id: userId } });
        if (!user) {
            throw new common_1.UnauthorizedException('User not found');
        }
        user.preferred_language = language;
        await this.users.save(user);
        return { message: 'Preferred language updated successfully.' };
    }
};
exports.AuthService = AuthService;
exports.AuthService = AuthService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(user_entity_1.User)),
    __param(1, (0, typeorm_1.InjectRepository)(user_session_entity_1.UserSession)),
    __param(2, (0, typeorm_1.InjectRepository)(user_verification_token_entity_1.UserVerificationToken)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        jwt_1.JwtService])
], AuthService);

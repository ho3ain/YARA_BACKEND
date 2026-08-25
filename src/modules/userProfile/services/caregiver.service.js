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
exports.CaregiverService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const crypto_1 = require("crypto");
const patient_entity_1 = require("../../../entities/user-profiles/patient.entity");
const caregiver_entity_1 = require("../../../entities/user-profiles/caregiver.entity");
const patient_caregiver_entity_1 = require("../../../entities/user-profiles/patient-caregiver.entity");
const caregiver_invite_entity_1 = require("../../../entities/user-profiles/caregiver-invite.entity");
const patient_caregiver_audit_logs_entity_1 = require("../../../entities/user-profiles/patient-caregiver-audit-logs.entity");
const caregiver_permission_enum_1 = require("../enums/caregiver-permission.enum");
const profileEvents_service_1 = require("./profileEvents.service");
let CaregiverService = class CaregiverService {
    constructor(patientRepo, caregiverRepo, patientCaregiverRepo, inviteRepo, auditRepo, profileEvents) {
        this.patientRepo = patientRepo;
        this.caregiverRepo = caregiverRepo;
        this.patientCaregiverRepo = patientCaregiverRepo;
        this.inviteRepo = inviteRepo;
        this.auditRepo = auditRepo;
        this.profileEvents = profileEvents;
    }
    normalizePermissions(permissions) {
        const normalized = permissions.map(caregiver_permission_enum_1.normalizeCaregiverPermission);
        if (normalized.some((permission) => permission === null)) {
            throw new common_1.BadRequestException('Invalid caregiver permission');
        }
        return [...new Set(normalized)];
    }
    isUniqueViolation(error) {
        return (typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === '23505');
    }
    async getPatientByUserIdOrFail(user_id) {
        const patient = await this.patientRepo.findOne({ where: { user_id } });
        if (!patient)
            throw new common_1.NotFoundException('Patient profile not found');
        return patient;
    }
    async getCaregiverByUserIdOrFail(user_id) {
        const caregiver = await this.caregiverRepo.findOne({ where: { user_id } });
        if (!caregiver)
            throw new common_1.NotFoundException('Caregiver profile not found');
        return caregiver;
    }
    async getCaregiverMe(user_id) {
        return this.getCaregiverByUserIdOrFail(user_id);
    }
    async updateCaregiverMe(user_id, dto) {
        const caregiver = await this.getCaregiverByUserIdOrFail(user_id);
        await this.caregiverRepo.update({ caregiver_id: caregiver.caregiver_id }, dto);
        return this.caregiverRepo.findOne({
            where: { caregiver_id: caregiver.caregiver_id },
        });
    }
    async listPatientCaregivers(patient_user_id, page = 1, limit = 10) {
        const patient = await this.getPatientByUserIdOrFail(patient_user_id);
        const [data, total] = await this.patientCaregiverRepo.findAndCount({
            where: { patient_id: patient.patient_id, deleted_at: (0, typeorm_2.IsNull)() },
            relations: ['caregiver'],
            skip: (page - 1) * limit,
            take: limit,
            order: { created_at: 'DESC' },
        });
        return {
            data,
            meta: { total, page, last_page: Math.ceil(total / limit) },
        };
    }
    async addPatientCaregiver(patient_user_id, caregiver_id, permissions) {
        const normalizedPermissions = this.normalizePermissions(permissions);
        const patient = await this.getPatientByUserIdOrFail(patient_user_id);
        const caregiver = await this.caregiverRepo.findOne({
            where: { caregiver_id },
        });
        if (!caregiver)
            throw new common_1.NotFoundException('Caregiver not found');
        return this.patientCaregiverRepo.manager.transaction(async (manager) => {
            const relationRepo = manager.getRepository(patient_caregiver_entity_1.PatientCaregiver);
            const auditRepo = manager.getRepository(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
            const existing = await relationRepo.findOne({
                where: { patient_id: patient.patient_id, caregiver_id },
                withDeleted: true,
            });
            if (existing && !existing.deleted_at)
                return existing;
            let relationship;
            let action;
            if (existing) {
                existing.deleted_at = null;
                existing.permissions = normalizedPermissions;
                relationship = await relationRepo.save(existing);
                action = 'RESTORE_CAREGIVER';
            }
            else {
                try {
                    relationship = await relationRepo.save(relationRepo.create({
                        patient_id: patient.patient_id,
                        caregiver_id,
                        permissions: normalizedPermissions,
                    }));
                }
                catch (error) {
                    if (this.isUniqueViolation(error)) {
                        throw new common_1.BadRequestException('Caregiver relationship already exists');
                    }
                    throw error;
                }
                action = 'ADD_CAREGIVER';
            }
            await auditRepo.save({
                patient_id: patient.patient_id,
                caregiver_id,
                action,
                performed_by: patient_user_id,
                new_permissions: normalizedPermissions,
            });
            this.profileEvents.emitCaregiverAdded({
                patient_id: patient.patient_id,
                caregiver_id,
                added_by: patient_user_id,
                permissions: normalizedPermissions,
                timestamp: new Date(),
            });
            return relationship;
        });
    }
    async updatePatientCaregiverPermissions(patient_user_id, caregiver_id, permissions) {
        const normalizedPermissions = this.normalizePermissions(permissions);
        const patient = await this.getPatientByUserIdOrFail(patient_user_id);
        return this.patientCaregiverRepo.manager.transaction(async (manager) => {
            const relationRepo = manager.getRepository(patient_caregiver_entity_1.PatientCaregiver);
            const auditRepo = manager.getRepository(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
            const existing = await relationRepo.findOne({
                where: {
                    patient_id: patient.patient_id,
                    caregiver_id,
                    deleted_at: (0, typeorm_2.IsNull)(),
                },
            });
            if (!existing) {
                throw new common_1.NotFoundException('Caregiver relation not found');
            }
            const old_permissions = existing.permissions ?? [];
            existing.permissions = normalizedPermissions;
            const saved = await relationRepo.save(existing);
            await auditRepo.save({
                patient_id: patient.patient_id,
                caregiver_id,
                action: 'UPDATE_PERMISSIONS',
                performed_by: patient_user_id,
                old_permissions,
                new_permissions: normalizedPermissions,
            });
            return saved;
        });
    }
    async deletePatientCaregiver(patient_user_id, caregiver_id) {
        const patient = await this.getPatientByUserIdOrFail(patient_user_id);
        return this.patientCaregiverRepo.manager.transaction(async (manager) => {
            const relationRepo = manager.getRepository(patient_caregiver_entity_1.PatientCaregiver);
            const auditRepo = manager.getRepository(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
            const existing = await relationRepo.findOne({
                where: { patient_id: patient.patient_id, caregiver_id },
                withDeleted: true,
            });
            if (!existing) {
                throw new common_1.NotFoundException('Caregiver relation not found');
            }
            if (existing.deleted_at) {
                return { deleted: true, already_revoked: true };
            }
            await relationRepo.softDelete({
                patient_id: patient.patient_id,
                caregiver_id,
            });
            await auditRepo.save({
                patient_id: patient.patient_id,
                caregiver_id,
                action: 'REVOKE_CAREGIVER',
                performed_by: patient_user_id,
                old_permissions: existing.permissions,
            });
            this.profileEvents.emitCaregiverRemoved({
                patient_id: patient.patient_id,
                caregiver_id,
                removed_by: patient_user_id,
                timestamp: new Date(),
            });
            return { deleted: true, already_revoked: false };
        });
    }
    async inviteCaregiver(patient_user_id, email, permissions) {
        const normalizedPermissions = this.normalizePermissions(permissions);
        const patient = await this.getPatientByUserIdOrFail(patient_user_id);
        return this.inviteRepo.manager.transaction(async (manager) => {
            const inviteRepo = manager.getRepository(caregiver_invite_entity_1.CaregiverInvite);
            const auditRepo = manager.getRepository(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const inviteCountToday = await inviteRepo.count({
                where: {
                    patient_id: patient.patient_id,
                    created_at: (0, typeorm_2.MoreThan)(today),
                },
            });
            if (inviteCountToday >= 5) {
                throw new common_1.BadRequestException('Invite limit reached for today');
            }
            const existingPending = await inviteRepo.findOne({
                where: { patient_id: patient.patient_id, email, status: 'pending' },
            });
            if (existingPending) {
                throw new common_1.BadRequestException('Pending invite already exists');
            }
            const rawToken = (0, crypto_1.randomBytes)(32).toString('hex');
            const hashedToken = (0, crypto_1.createHash)('sha256').update(rawToken).digest('hex');
            const saved = await inviteRepo.save(inviteRepo.create({
                patient_id: patient.patient_id,
                email,
                token: hashedToken,
                permissions: normalizedPermissions,
                expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24),
                status: 'pending',
            }));
            await auditRepo.save({
                patient_id: patient.patient_id,
                action: 'INVITE_SENT',
                performed_by: patient_user_id,
                new_permissions: normalizedPermissions,
            });
            this.profileEvents.emitCaregiverInviteSent({
                patient_id: patient.patient_id,
                email,
                invited_by: patient_user_id,
                invite_id: saved.id,
                timestamp: new Date(),
            });
            return {
                invite_id: saved.id,
                invite_token: rawToken,
                expires_at: saved.expires_at,
            };
        });
    }
    async acceptCaregiverInvite(token, caregiver_user_id) {
        return this.inviteRepo.manager.transaction(async (manager) => {
            const inviteRepo = manager.getRepository(caregiver_invite_entity_1.CaregiverInvite);
            const relationRepo = manager.getRepository(patient_caregiver_entity_1.PatientCaregiver);
            const auditRepo = manager.getRepository(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog);
            const caregiverRepo = manager.getRepository(caregiver_entity_1.Caregiver);
            const hashedToken = (0, crypto_1.createHash)('sha256').update(token).digest('hex');
            const invite = await inviteRepo
                .createQueryBuilder('invite')
                .setLock('pessimistic_write')
                .where('invite.token = :token', { token: hashedToken })
                .getOne();
            if (!invite)
                throw new common_1.NotFoundException('Invite not found');
            if (invite.status !== 'pending') {
                throw new common_1.BadRequestException('Invite already used');
            }
            if (invite.expires_at < new Date()) {
                throw new common_1.BadRequestException('Invite expired');
            }
            const caregiver = await caregiverRepo.findOne({
                where: { user_id: caregiver_user_id },
            });
            if (!caregiver)
                throw new common_1.NotFoundException('Caregiver not found');
            const normalizedPermissions = this.normalizePermissions(invite.permissions ?? []);
            const existing = await relationRepo.findOne({
                where: {
                    patient_id: invite.patient_id,
                    caregiver_id: caregiver.caregiver_id,
                },
                withDeleted: true,
            });
            if (existing && !existing.deleted_at) {
                throw new common_1.BadRequestException('Caregiver already linked');
            }
            let relationship;
            let action = 'INVITE_ACCEPTED';
            if (existing) {
                existing.deleted_at = null;
                existing.permissions = normalizedPermissions;
                relationship = await relationRepo.save(existing);
                action = 'INVITE_ACCEPTED_RESTORED';
            }
            else {
                try {
                    relationship = await relationRepo.save(relationRepo.create({
                        patient_id: invite.patient_id,
                        caregiver_id: caregiver.caregiver_id,
                        permissions: normalizedPermissions,
                    }));
                }
                catch (error) {
                    if (this.isUniqueViolation(error)) {
                        throw new common_1.BadRequestException('Caregiver relationship already exists');
                    }
                    throw error;
                }
            }
            invite.status = 'accepted';
            invite.accepted_at = new Date();
            await inviteRepo.save(invite);
            await auditRepo.save({
                patient_id: invite.patient_id,
                caregiver_id: caregiver.caregiver_id,
                action,
                performed_by: caregiver.user_id,
                new_permissions: normalizedPermissions,
            });
            this.profileEvents.emitCaregiverInviteAccepted({
                patient_id: invite.patient_id,
                caregiver_id: caregiver.caregiver_id,
                invite_id: invite.id,
                timestamp: new Date(),
            });
            return relationship;
        });
    }
};
exports.CaregiverService = CaregiverService;
exports.CaregiverService = CaregiverService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(patient_entity_1.Patient)),
    __param(1, (0, typeorm_1.InjectRepository)(caregiver_entity_1.Caregiver)),
    __param(2, (0, typeorm_1.InjectRepository)(patient_caregiver_entity_1.PatientCaregiver)),
    __param(3, (0, typeorm_1.InjectRepository)(caregiver_invite_entity_1.CaregiverInvite)),
    __param(4, (0, typeorm_1.InjectRepository)(patient_caregiver_audit_logs_entity_1.PatientCaregiverAuditLog)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        profileEvents_service_1.ProfileEventsService])
], CaregiverService);

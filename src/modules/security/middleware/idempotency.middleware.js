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
exports.IdempotencyMiddleware = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("typeorm");
const idempotency_key_entity_1 = require("../../../entities/public/idempotency-key.entity");
let IdempotencyMiddleware = class IdempotencyMiddleware {
    constructor(dataSource) {
        this.dataSource = dataSource;
    }
    async use(req, res, next) {
        const keyHeader = req.headers['idempotency-key'];
        if (!keyHeader) {
            return next();
        }
        const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
        const repo = this.dataSource.getRepository(idempotency_key_entity_1.ApiIdempotencyKey);
        const existing = await repo.findOne({
            where: { key },
        });
        if (existing?.response) {
            return res.json(existing.response);
        }
        const originalJson = res.json.bind(res);
        res.json = (body) => {
            repo
                .save({
                key,
                user_id: req.user?.user_id,
                endpoint: req.originalUrl,
                response: body,
            })
                .catch(() => { });
            return originalJson(body);
        };
        next();
    }
};
exports.IdempotencyMiddleware = IdempotencyMiddleware;
exports.IdempotencyMiddleware = IdempotencyMiddleware = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeorm_1.DataSource])
], IdempotencyMiddleware);

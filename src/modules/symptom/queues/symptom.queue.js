"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomJobType = exports.SYMPTOM_QUEUE = void 0;
exports.SYMPTOM_QUEUE = 'symptom-analytics';
var SymptomJobType;
(function (SymptomJobType) {
    SymptomJobType["LOG_CREATED"] = "symptom-log-created";
    SymptomJobType["AGGREGATE"] = "symptom-aggregate";
    SymptomJobType["GENERATE_INSIGHT"] = "symptom-generate-insight";
})(SymptomJobType || (exports.SymptomJobType = SymptomJobType = {}));

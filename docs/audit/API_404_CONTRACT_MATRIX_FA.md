# ماتریس قرارداد Endpointهای YARA_APP و YARA_BACKEND

> این سند خروجی بازبینی ایستای کد فعلی است و برای هر Call Site اپ، زنجیرهٔ Method/Path، Handler ثبت‌شدهٔ Backend و حضور همان Method/Path در OpenAPI را نشان می‌دهد. این ماتریس به‌تنهایی اثبات نمی‌کند که یک شناسهٔ واقعی در دیتابیس وجود دارد یا کاربر مالک آن است؛ آن معناها در گزارش شواهد و تست‌های متمرکز جداگانه پوشش داده شده‌اند.

## خلاصهٔ شمارش

- App HTTP call sites استخراج‌شده: **132**
- ترکیب‌های یکتای Method/Path در App: **130**
- Routeهای Backend استخراج‌شده: **357**
- Controller دارای Route: **80**؛ نام Controller ثبت‌شده در ماژول‌ها: **81**
- Call site دارای تطابق دقیق Method/Path با Handler ثبت‌شده: **131**
- Call site بدون مسیر لفظی مستقل: **1** (بازارسال پیکربندی Axios بعد از Refresh؛ Endpoint جداگانه نیست)
- Base URL از `EXPO_PUBLIC_API_BASE_URL` می‌آید و Backend برای این مسیرها Global Prefix جداگانه‌ای مانند `/api` ندارد؛ بنابراین URL نهایی برابر `{EXPO_PUBLIC_API_BASE_URL}{path}` است.

## بخش ۱ — همهٔ Call Siteهای App

| # | Feature | App source | Method | Runtime path | Backend handler | Backend source | OpenAPI | طبقه‌بندی |
|---:|---|---|---|---|---|---|---|---|
| 1 | transport/auth-refresh | `src/lib/api/client.ts:62` | POST | `/auth/refresh` | `AuthController.refresh` | `src/modules/auth/auth.controller.ts:106` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 2 | transport/auth-refresh | `src/lib/api/client.ts:251` | REQUEST | `همان Config درخواست اولیه پس از Refresh` | `—` | `—` | نامرتبط | Transport retry؛ Endpoint مستقل نیست |
| 3 | account | `src/lib/api/endpoints/account.ts:24` | GET | `/auth/me` | `AuthController.me` | `src/modules/auth/auth.controller.ts:118` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 4 | account | `src/lib/api/endpoints/account.ts:28` | PATCH | `/auth/onboarding-status` | `AuthController.updateOnboardingStatus` | `src/modules/auth/auth.controller.ts:177` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 5 | activity | `src/lib/api/endpoints/activity.ts:36` | GET | `/activities/catalog` | `ActivityTemplateController.list` | `src/modules/activities/controllers/activityTemplate.controller.ts:15` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 6 | activity | `src/lib/api/endpoints/activity.ts:41` | POST | `/activities/plans` | `ActivityPlanController.create` | `src/modules/activities/controllers/activityPlan.controller.ts:36` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 7 | activity | `src/lib/api/endpoints/activity.ts:48` | POST | `/activities/logs` | `ActivityLogController.log` | `src/modules/activities/controllers/activityLog.controller.ts:23` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 8 | auth | `src/lib/api/endpoints/auth.ts:29` | POST | `/auth/dev-login` | `AuthController.devLogin` | `src/modules/auth/auth.controller.ts:43` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 9 | auth | `src/lib/api/endpoints/auth.ts:36` | POST | `/auth/phone/request-otp` | `AuthController.requestOtp` | `src/modules/auth/auth.controller.ts:55` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 10 | auth | `src/lib/api/endpoints/auth.ts:42` | POST | `/auth/phone/verify-otp` | `AuthController.verifyOtp` | `src/modules/auth/auth.controller.ts:61` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 11 | auth | `src/lib/api/endpoints/auth.ts:48` | POST | `/auth/register/patient` | `AuthController.registerPatient` | `src/modules/auth/auth.controller.ts:73` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 12 | auth | `src/lib/api/endpoints/auth.ts:54` | POST | `/auth/refresh` | `AuthController.refresh` | `src/modules/auth/auth.controller.ts:106` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 13 | auth | `src/lib/api/endpoints/auth.ts:59` | GET | `/auth/me` | `AuthController.me` | `src/modules/auth/auth.controller.ts:118` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 14 | auth | `src/lib/api/endpoints/auth.ts:71` | POST | `/auth/logout` | `AuthController.logout` | `src/modules/auth/auth.controller.ts:188` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 15 | caregiver | `src/lib/api/endpoints/caregiver.ts:24` | GET | `/caregiver/profile/me` | `CaregiverProfileController.getCaregiverMe` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:33` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 16 | caregiver | `src/lib/api/endpoints/caregiver.ts:30` | PATCH | `/caregiver/profile/me` | `CaregiverProfileController.updateCaregiverMe` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:39` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 17 | connection | `src/lib/api/endpoints/connection.ts:39` | POST | `/connection-requests` | `ConnectionRequestController.create` | `src/modules/connection/controllers/connectionRequest.controller.ts:53` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 18 | connection | `src/lib/api/endpoints/connection.ts:48` | GET | `/connection-requests/{id}` | `ConnectionRequestController.getById` | `src/modules/connection/controllers/connectionRequest.controller.ts:92` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 19 | connection | `src/lib/api/endpoints/connection.ts:54` | GET | `/connection-requests/lookup` | `ConnectionRequestController.lookup` | `src/modules/connection/controllers/connectionRequest.controller.ts:74` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 20 | connection | `src/lib/api/endpoints/connection.ts:63` | POST | `/connection-requests/{id}/regenerate` | `ConnectionRequestController.regenerate` | `src/modules/connection/controllers/connectionRequest.controller.ts:120` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 21 | connection | `src/lib/api/endpoints/connection.ts:71` | DELETE | `/connection-requests/{id}` | `ConnectionRequestController.revoke` | `src/modules/connection/controllers/connectionRequest.controller.ts:138` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 22 | connection | `src/lib/api/endpoints/connection.ts:77` | POST | `/connection-requests/{id}/accept` | `ConnectionRequestController.accept` | `src/modules/connection/controllers/connectionRequest.controller.ts:160` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 23 | connection | `src/lib/api/endpoints/connection.ts:83` | POST | `/connection-requests/{id}/reject` | `ConnectionRequestController.reject` | `src/modules/connection/controllers/connectionRequest.controller.ts:210` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 24 | connection | `src/lib/api/endpoints/connection.ts:92` | GET | `/connections` | `ConnectionController.list` | `src/modules/connection/controllers/connection.controller.ts:36` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 25 | connection | `src/lib/api/endpoints/connection.ts:98` | GET | `/connections/{id}` | `ConnectionController.getById` | `src/modules/connection/controllers/connection.controller.ts:64` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 26 | connection | `src/lib/api/endpoints/connection.ts:105` | PATCH | `/connections/{id}/permissions` | `ConnectionController.updatePermissions` | `src/modules/connection/controllers/connection.controller.ts:79` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 27 | connection | `src/lib/api/endpoints/connection.ts:111` | DELETE | `/connections/{id}` | `ConnectionController.revoke` | `src/modules/connection/controllers/connection.controller.ts:98` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 28 | content | `src/lib/api/endpoints/content.ts:534` | GET | `/content/for-me` | `ContentController.forMe` | `src/modules/content/controllers/content.controller.ts:66` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 29 | content | `src/lib/api/endpoints/content.ts:540` | GET | `/content/articles/{articleId}` | `ContentController.detail` | `src/modules/content/controllers/content.controller.ts:122` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 30 | content | `src/lib/api/endpoints/content.ts:557` | GET | `/content/articles` | `ContentController.listArticles` | `src/modules/content/controllers/content.controller.ts:81` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 31 | content | `src/lib/api/endpoints/content.ts:563` | POST | `/content/articles/{articleId}/impression` | `ContentController.impression` | `src/modules/content/controllers/content.controller.ts:140` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 32 | content | `src/lib/api/endpoints/content.ts:574` | POST | `/content/articles/{articleId}/interaction` | `ContentController.interact` | `src/modules/content/controllers/content.controller.ts:157` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 33 | content | `src/lib/api/endpoints/content.ts:581` | POST | `/content/articles/{articleId}/save` | `ContentController.save` | `src/modules/content/controllers/content.controller.ts:184` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 34 | content | `src/lib/api/endpoints/content.ts:588` | POST | `/content/articles/{articleId}/unsave` | `ContentController.unsave` | `src/modules/content/controllers/content.controller.ts:195` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 35 | content | `src/lib/api/endpoints/content.ts:595` | POST | `/content/articles/{articleId}/hide` | `ContentController.hide` | `src/modules/content/controllers/content.controller.ts:205` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 36 | content | `src/lib/api/endpoints/content.ts:602` | POST | `/content/articles/{articleId}/less-like-this` | `ContentController.lessLike` | `src/modules/content/controllers/content.controller.ts:215` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 37 | content | `src/lib/api/endpoints/content.ts:611` | POST | `/content/articles/{articleId}/feedback` | `ContentController.feedback` | `src/modules/content/controllers/content.controller.ts:233` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 38 | content | `src/lib/api/endpoints/content.ts:618` | GET | `/content/saved` | `ContentController.saved` | `src/modules/content/controllers/content.controller.ts:260` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 39 | content | `src/lib/api/endpoints/content.ts:623` | GET | `/content/settings` | `ContentController.settings` | `src/modules/content/controllers/content.controller.ts:296` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 40 | content | `src/lib/api/endpoints/content.ts:626` | POST | `/content/settings` | `ContentController.updateSettings` | `src/modules/content/controllers/content.controller.ts:301` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 41 | content | `src/lib/api/endpoints/content.ts:636` | GET | `/content/journeys` | `ContentController.journeyShelf` | `src/modules/content/controllers/content.controller.ts:313` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 42 | content | `src/lib/api/endpoints/content.ts:641` | GET | `/content/journeys/active` | `ContentController.activeJourneys` | `src/modules/content/controllers/content.controller.ts:326` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 43 | content | `src/lib/api/endpoints/content.ts:647` | GET | `/content/journeys/{journeyId}` | `ContentController.journey` | `src/modules/content/controllers/content.controller.ts:331` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 44 | content | `src/lib/api/endpoints/content.ts:653` | POST | `/content/journeys/{journeyId}/start` | `ContentController.startJourney` | `src/modules/content/controllers/content.controller.ts:346` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 45 | content | `src/lib/api/endpoints/content.ts:663` | POST | `/content/journeys/progress` | `ContentController.completeStep` | `src/modules/content/controllers/content.controller.ts:355` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 46 | content | `src/lib/api/endpoints/content.ts:677` | GET | `/content/campaigns/for-me` | `ContentCampaignController.forMe` | `src/modules/content/controllers/content-campaign.controller.ts:46` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 47 | content | `src/lib/api/endpoints/content.ts:683` | POST | `/content/campaigns/{campaignId}/impression` | `ContentCampaignController.impression` | `src/modules/content/controllers/content-campaign.controller.ts:60` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 48 | content | `src/lib/api/endpoints/content.ts:696` | POST | `/content/campaigns/{campaignId}/interaction` | `ContentCampaignController.interact` | `src/modules/content/controllers/content-campaign.controller.ts:78` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 49 | measurement | `src/lib/api/endpoints/measurement.ts:43` | GET | `/measurement/catalog` | `MeasurementCatalogController.list` | `src/modules/measurement/controllers/measurementCatalog.controller.ts:16` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 50 | measurement | `src/lib/api/endpoints/measurement.ts:48` | GET | `/measurement/catalog/search` | `MeasurementCatalogController.search` | `src/modules/measurement/controllers/measurementCatalog.controller.ts:28` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 51 | measurement | `src/lib/api/endpoints/measurement.ts:55` | POST | `/measurement/plans` | `MeasurementPlanController.create` | `src/modules/measurement/controllers/measurementPlan.controller.ts:25` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 52 | measurement | `src/lib/api/endpoints/measurement.ts:63` | POST | `/measurement/records` | `MeasurementRecordController.create` | `src/modules/measurement/controllers/measurementRecord.controller.ts:34` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 53 | medication | `src/lib/api/endpoints/medication.ts:171` | GET | `/medication/catalog` | `MedicationCatalogController.listMedications` | `src/modules/medication/controllers/medicationCatalog.controller.ts:32` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 54 | medication | `src/lib/api/endpoints/medication.ts:183` | GET | `/conditions` | `MedicalConditionController.search` | `src/modules/medication/controllers/medicalCondition.controller.ts:14` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 55 | medication | `src/lib/api/endpoints/medication.ts:192` | GET | `/medication/my` | `PatientMedicationController.list` | `src/modules/medication/controllers/patientMedication.controller.ts:38` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 56 | medication | `src/lib/api/endpoints/medication.ts:209` | POST | `/medication/my` | `PatientMedicationController.create` | `src/modules/medication/controllers/patientMedication.controller.ts:54` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 57 | medication | `src/lib/api/endpoints/medication.ts:233` | POST | `/medication/my/plans` | `MedicationPlanController.create` | `src/modules/medication/controllers/medicationPlan.controller.ts:89` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 58 | medication | `src/lib/api/endpoints/medication.ts:253` | POST | `/medication/my/plans/schedule-preview` | `MedicationPlanController.schedulePreview` | `src/modules/medication/controllers/medicationPlan.controller.ts:40` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 59 | medication | `src/lib/api/endpoints/medication.ts:276` | POST | `/medication/my/inventory` | `MedicationInventoryController.upsert` | `src/modules/medication/controllers/medicationInventory.controller.ts:36` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 60 | medication | `src/lib/api/endpoints/medication.ts:290` | PATCH | `/medication/my/{patientMedicationId}` | `PatientMedicationController.update` | `src/modules/medication/controllers/patientMedication.controller.ts:99` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 61 | medication | `src/lib/api/endpoints/medication.ts:303` | GET | `/medication/my/plans` | `MedicationPlanController.list` | `src/modules/medication/controllers/medicationPlan.controller.ts:73` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 62 | medication | `src/lib/api/endpoints/medication.ts:316` | PATCH | `/medication/my/plans/{planId}` | `MedicationPlanController.update` | `src/modules/medication/controllers/medicationPlan.controller.ts:106` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 63 | medication | `src/lib/api/endpoints/medication.ts:332` | GET | `/medication/my/{patientMedicationId}` | `PatientMedicationController.get` | `src/modules/medication/controllers/patientMedication.controller.ts:69` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 64 | medication | `src/lib/api/endpoints/medication.ts:344` | GET | `/medication/my/inventory/{patientMedicationId}` | `MedicationInventoryController.get` | `src/modules/medication/controllers/medicationInventory.controller.ts:52` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 65 | medication | `src/lib/api/endpoints/medication.ts:358` | PATCH | `/medication/my/inventory/{patientMedicationId}/settings` | `MedicationInventoryController.updateSettings` | `src/modules/medication/controllers/medicationInventory.controller.ts:67` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 66 | medication | `src/lib/api/endpoints/medication.ts:376` | POST | `/medication/my/inventory/{patientMedicationId}/events` | `MedicationInventoryController.applyEvent` | `src/modules/medication/controllers/medicationInventory.controller.ts:83` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 67 | medication | `src/lib/api/endpoints/medication.ts:393` | GET | `/medication/my/inventory/{patientMedicationId}/events` | `MedicationInventoryController.listEvents` | `src/modules/medication/controllers/medicationInventory.controller.ts:99` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 68 | medication | `src/lib/api/endpoints/medication.ts:411` | DELETE | `/medication/my/plans/{planId}` | `MedicationPlanController.delete` | `src/modules/medication/controllers/medicationPlan.controller.ts:125` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 69 | notification | `src/lib/api/endpoints/notification.ts:19` | GET | `/notifications/unread-count` | `NotificationController.getUnreadCount` | `src/modules/notification/controllers/notification.controller.ts:59` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 70 | notification | `src/lib/api/endpoints/notification.ts:25` | GET | `/notifications` | `NotificationController.findAll` | `src/modules/notification/controllers/notification.controller.ts:66` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 71 | notification | `src/lib/api/endpoints/notification.ts:32` | PUT | `/notifications/{id}/read` | `NotificationController.markAsRead` | `src/modules/notification/controllers/notification.controller.ts:124` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 72 | patient | `src/lib/api/endpoints/patient.ts:28` | GET | `/patient/profile/me` | `PatientProfileController.getPatientMe` | `src/modules/userProfile/controllers/patientProfile.controller.ts:50` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 73 | patient | `src/lib/api/endpoints/patient.ts:38` | GET | `/patient/profile/me/with-completion` | `PatientProfileController.getPatientMeWithCompletion` | `src/modules/userProfile/controllers/patientProfile.controller.ts:57` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 74 | patient | `src/lib/api/endpoints/patient.ts:44` | POST | `/patient/profile/me` | `PatientProfileController.createPatientMe` | `src/modules/userProfile/controllers/patientProfile.controller.ts:41` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 75 | patient | `src/lib/api/endpoints/patient.ts:50` | PATCH | `/patient/profile/me` | `PatientProfileController.updatePatientMe` | `src/modules/userProfile/controllers/patientProfile.controller.ts:62` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 76 | progress | `src/lib/api/endpoints/progress.ts:381` | GET | `/progress/persons` | `ProgressController.persons` | `src/modules/progress/controllers/progress.controller.ts:70` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 77 | progress | `src/lib/api/endpoints/progress.ts:384` | GET | `/progress/aggregate` | `ProgressController.aggregate` | `src/modules/progress/controllers/progress.controller.ts:82` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 78 | progress | `src/lib/api/endpoints/progress.ts:391` | GET | `/progress/months` | `ProgressController.months` | `src/modules/progress/controllers/progress.controller.ts:99` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 79 | progress | `src/lib/api/endpoints/progress.ts:398` | GET | `/progress/view-config` | `ProgressController.viewConfig` | `src/modules/progress/controllers/progress.controller.ts:113` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 80 | progress | `src/lib/api/endpoints/progress.ts:405` | PUT | `/progress/view-config` | `ProgressController.updateViewConfig` | `src/modules/progress/controllers/progress.controller.ts:122` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 81 | progress | `src/lib/api/endpoints/progress.ts:414` | PUT | `/progress/view-config/sections/{sectionId}` | `ProgressController.patchSection` | `src/modules/progress/controllers/progress.controller.ts:136` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 82 | progress | `src/lib/api/endpoints/progress.ts:422` | POST | `/progress/export/pdf` | `ProgressController.exportPdf` | `src/modules/progress/controllers/progress.controller.ts:158` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 83 | progress | `src/lib/api/endpoints/progress.ts:425` | POST | `/progress/share-codes` | `ProgressController.createShareCode` | `src/modules/progress/controllers/progress.controller.ts:177` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 84 | progress | `src/lib/api/endpoints/progress.ts:430` | GET | `/progress/share-codes` | `ProgressController.listShareCodes` | `src/modules/progress/controllers/progress.controller.ts:198` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 85 | progress | `src/lib/api/endpoints/progress.ts:437` | POST | `/progress/share-codes/{codeId}/revoke` | `ProgressController.revokeShareCode` | `src/modules/progress/controllers/progress.controller.ts:207` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 86 | progress | `src/lib/api/endpoints/progress.ts:446` | POST | `/progress/share-codes/redeem` | `ProgressController.redeem` | `src/modules/progress/controllers/progress.controller.ts:218` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 87 | progress | `src/lib/api/endpoints/progress.ts:481` | GET | `/progress/share-view/granted` | `ProgressShareViewController.granted` | `src/modules/progress/controllers/progress-share-view.controller.ts:46` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 88 | progress | `src/lib/api/endpoints/progress.ts:488` | GET | `/progress/share-view/aggregate` | `ProgressShareViewController.aggregate` | `src/modules/progress/controllers/progress-share-view.controller.ts:58` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 89 | reminder | `src/lib/api/endpoints/reminder.ts:38` | GET | `/reminders/today` | `ReminderController.today` | `src/modules/reminder-core/controllers/reminder.controller.ts:85` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 90 | reminder | `src/lib/api/endpoints/reminder.ts:53` | GET | `/reminders/history` | `ReminderController.history` | `src/modules/reminder-core/controllers/reminder.controller.ts:98` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 91 | reminder | `src/lib/api/endpoints/reminder.ts:60` | GET | `/reminders/performance` | `ReminderController.performance` | `src/modules/reminder-core/controllers/reminder.controller.ts:43` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 92 | reminder | `src/lib/api/endpoints/reminder.ts:67` | GET | `/reminders/streak` | `ReminderController.streak` | `src/modules/reminder-core/controllers/reminder.controller.ts:57` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 93 | reminder | `src/lib/api/endpoints/reminder.ts:74` | POST | `/reminders/occurrences/{id}/complete` | `ReminderController.complete` | `src/modules/reminder-core/controllers/reminder.controller.ts:156` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 94 | reminder | `src/lib/api/endpoints/reminder.ts:81` | POST | `/reminders/occurrences/{id}/skip` | `ReminderController.skip` | `src/modules/reminder-core/controllers/reminder.controller.ts:170` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 95 | reminder | `src/lib/api/endpoints/reminder.ts:92` | PATCH | `/reminders/occurrences/{id}` | `ReminderController.updateOccurrence` | `src/modules/reminder-core/controllers/reminder.controller.ts:69` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 96 | reminder | `src/lib/api/endpoints/reminder.ts:99` | POST | `/reminders` | `ReminderController.create` | `src/modules/reminder-core/controllers/reminder.controller.ts:79` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 97 | settings | `src/lib/api/endpoints/settings.ts:110` | GET | `/auth/settings` | `UserSettingsController.read` | `src/modules/auth/controllers/user-settings.controller.ts:27` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 98 | settings | `src/lib/api/endpoints/settings.ts:118` | PATCH | `/auth/settings` | `UserSettingsController.update` | `src/modules/auth/controllers/user-settings.controller.ts:36` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 99 | settings | `src/lib/api/endpoints/settings.ts:127` | GET | `/notifications/preferences/me` | `NotificationPreferencesController.getMyPreferences` | `src/modules/notification/controllers/notificationPreferences.controller.ts:25` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 100 | settings | `src/lib/api/endpoints/settings.ts:133` | PUT | `/notifications/preferences/me` | `NotificationPreferencesController.updateMyPreferences` | `src/modules/notification/controllers/notificationPreferences.controller.ts:34` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 101 | settings | `src/lib/api/endpoints/settings.ts:141` | GET | `/account/consents` | `ConsentsController.list` | `src/modules/consents/controllers/consents.controller.ts:29` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 102 | settings | `src/lib/api/endpoints/settings.ts:147` | PUT | `/account/consents` | `ConsentsController.update` | `src/modules/consents/controllers/consents.controller.ts:44` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 103 | settings | `src/lib/api/endpoints/settings.ts:151` | GET | `/account/export/status` | `AccountDataController.exportStatus` | `src/modules/account-data/controllers/accountData.controller.ts:52` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 104 | settings | `src/lib/api/endpoints/settings.ts:155` | POST | `/account/export/csv` | `AccountDataController.requestCsv` | `src/modules/account-data/controllers/accountData.controller.ts:66` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 105 | settings | `src/lib/api/endpoints/settings.ts:169` | GET | `/account/data/manifest` | `AccountDataController.manifest` | `src/modules/account-data/controllers/accountData.controller.ts:100` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 106 | settings | `src/lib/api/endpoints/settings.ts:173` | POST | `/account/data/erase/challenge` | `AccountDataController.eraseChallenge` | `src/modules/account-data/controllers/accountData.controller.ts:113` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 107 | settings | `src/lib/api/endpoints/settings.ts:177` | POST | `/account/data/erase/challenge/verify` | `AccountDataController.eraseChallengeVerify` | `src/modules/account-data/controllers/accountData.controller.ts:125` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 108 | settings | `src/lib/api/endpoints/settings.ts:183` | POST | `/account/data/erase` | `AccountDataController.eraseData` | `src/modules/account-data/controllers/accountData.controller.ts:142` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 109 | settings | `src/lib/api/endpoints/settings.ts:191` | GET | `/account/app-lock` | `AppLockController.state` | `src/modules/security/controllers/appLock.controller.ts:40` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 110 | settings | `src/lib/api/endpoints/settings.ts:193` | POST | `/account/app-lock/enable` | `AppLockController.enable` | `src/modules/security/controllers/appLock.controller.ts:47` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 111 | settings | `src/lib/api/endpoints/settings.ts:195` | POST | `/account/app-lock/disable` | `AppLockController.disable` | `src/modules/security/controllers/appLock.controller.ts:57` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 112 | settings | `src/lib/api/endpoints/settings.ts:198` | PATCH | `/account/app-lock/biometric` | `AppLockController.biometric` | `src/modules/security/controllers/appLock.controller.ts:64` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 113 | settings | `src/lib/api/endpoints/settings.ts:203` | POST | `/account/app-lock/failure` | `AppLockController.failure` | `src/modules/security/controllers/appLock.controller.ts:74` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 114 | settings | `src/lib/api/endpoints/settings.ts:206` | POST | `/account/app-lock/verified` | `AppLockController.verified` | `src/modules/security/controllers/appLock.controller.ts:82` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 115 | settings | `src/lib/api/endpoints/settings.ts:209` | POST | `/account/app-lock/recovery/request` | `AppLockController.recoveryRequest` | `src/modules/security/controllers/appLock.controller.ts:89` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 116 | settings | `src/lib/api/endpoints/settings.ts:212` | POST | `/account/app-lock/recovery/verify` | `AppLockController.recoveryVerify` | `src/modules/security/controllers/appLock.controller.ts:97` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 117 | settings | `src/lib/api/endpoints/settings.ts:220` | POST | `/account/app-lock/recovery/reset` | `AppLockController.recoveryReset` | `src/modules/security/controllers/appLock.controller.ts:110` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 118 | settings | `src/lib/api/endpoints/settings.ts:226` | GET | `/health/connector` | `HealthConnectionController.status` | `src/modules/health-connection/controllers/healthConnection.controller.ts:47` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 119 | settings | `src/lib/api/endpoints/settings.ts:237` | PATCH | `/health/connector` | `HealthConnectionController.patch` | `src/modules/health-connection/controllers/healthConnection.controller.ts:56` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 120 | settings | `src/lib/api/endpoints/settings.ts:240` | DELETE | `/health/connector/{provider}` | `HealthConnectionController.disconnect` | `src/modules/health-connection/controllers/healthConnection.controller.ts:117` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 121 | support | `src/lib/api/endpoints/support.ts:168` | GET | `/support/tickets` | `SupportTicketsController.list` | `src/modules/support/controllers/support-tickets.controller.ts:89` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 122 | support | `src/lib/api/endpoints/support.ts:174` | GET | `/support/tickets/{ticketId}` | `SupportTicketsController.detail` | `src/modules/support/controllers/support-tickets.controller.ts:316` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 123 | support | `src/lib/api/endpoints/support.ts:180` | GET | `/support/tickets/{ticketId}/messages` | `SupportTicketsController.messages` | `src/modules/support/controllers/support-tickets.controller.ts:150` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 124 | support | `src/lib/api/endpoints/support.ts:189` | POST | `/support/tickets` | `SupportTicketsController.create` | `src/modules/support/controllers/support-tickets.controller.ts:101` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 125 | support | `src/lib/api/endpoints/support.ts:201` | POST | `/support/tickets/{ticketId}/messages` | `SupportTicketsController.postMessage` | `src/modules/support/controllers/support-tickets.controller.ts:168` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 126 | support | `src/lib/api/endpoints/support.ts:215` | GET | `/support/categories` | `SupportCategoriesController.list` | `src/modules/support/controllers/support-categories.controller.ts:33` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 127 | symptom | `src/lib/api/endpoints/symptom.ts:58` | GET | `/symptoms/catalog` | `SymptomController.getCatalog` | `src/modules/symptom/controllers/symptom.controller.ts:40` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 128 | symptom | `src/lib/api/endpoints/symptom.ts:63` | GET | `/symptoms/catalog/search` | `SymptomController.search` | `src/modules/symptom/controllers/symptom.controller.ts:47` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 129 | symptom | `src/lib/api/endpoints/symptom.ts:68` | POST | `/symptoms/plans` | `SymptomController.createPlan` | `src/modules/symptom/controllers/symptom.controller.ts:54` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 130 | symptom | `src/lib/api/endpoints/symptom.ts:75` | POST | `/symptom-logs` | `SymptomLogController.createLog` | `src/modules/symptom/controllers/symptomLog.controller.ts:38` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 131 | settings | `src/lib/settings/installPrincipal.ts:61` | POST | `/auth/device/register` | `DeviceRegistrationController.register` | `src/modules/account-data/controllers/deviceRegistration.controller.ts:31` | دارد | تطابق Method/Path با Handler ثبت‌شده |
| 132 | settings | `src/lib/settings/installPrincipal.ts:79` | POST | `/auth/device/link` | `DeviceRegistrationController.link` | `src/modules/account-data/controllers/deviceRegistration.controller.ts:48` | دارد | تطابق Method/Path با Handler ثبت‌شده |

## بخش ۲ — همهٔ Routeهای Backend

این بخش برای تشخیص Routeهای ثبت‌نشده، مسیرهای بدون مصرف‌کنندهٔ فعلی App و اختلاف OpenAPI است. «مصرف App» فقط تعداد Call Siteهای منطبق در همین استخراج را نشان می‌دهد؛ صفر بودن آن به‌معنای بی‌مصرف بودن Endpoint برای Panel، Website، تست یا کلاینت‌های دیگر نیست.

| # | Method | Backend path | Handler | Controller | Backend source | ثبت در ماژول | OpenAPI | Call Site App |
|---:|---|---|---|---|---|---|---|---:|
| 1 | GET | `/account/export/status` | `exportStatus` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:52` | بله | دارد | 1 |
| 2 | POST | `/account/export/csv` | `requestCsv` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:66` | بله | دارد | 1 |
| 3 | GET | `/account/export/jobs/:exportId` | `job` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:84` | بله | دارد | 0 |
| 4 | GET | `/account/data/manifest` | `manifest` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:100` | بله | دارد | 1 |
| 5 | POST | `/account/data/erase/challenge` | `eraseChallenge` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:113` | بله | دارد | 1 |
| 6 | POST | `/account/data/erase/challenge/verify` | `eraseChallengeVerify` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:125` | بله | دارد | 1 |
| 7 | POST | `/account/data/erase` | `eraseData` | `AccountDataController` | `src/modules/account-data/controllers/accountData.controller.ts:142` | بله | دارد | 1 |
| 8 | POST | `/auth/device/register` | `register` | `DeviceRegistrationController` | `src/modules/account-data/controllers/deviceRegistration.controller.ts:31` | بله | دارد | 1 |
| 9 | POST | `/auth/device/link` | `link` | `DeviceRegistrationController` | `src/modules/account-data/controllers/deviceRegistration.controller.ts:48` | بله | دارد | 1 |
| 10 | GET | `/activities/analytics/stats` | `getStats` | `ActivityAnalyticsController` | `src/modules/activities/controllers/activityAnalytics.controller.ts:33` | بله | دارد | 0 |
| 11 | POST | `/activities/logs` | `log` | `ActivityLogController` | `src/modules/activities/controllers/activityLog.controller.ts:23` | بله | دارد | 1 |
| 12 | POST | `/activities/plans` | `create` | `ActivityPlanController` | `src/modules/activities/controllers/activityPlan.controller.ts:36` | بله | دارد | 1 |
| 13 | PATCH | `/activities/plans/:id` | `update` | `ActivityPlanController` | `src/modules/activities/controllers/activityPlan.controller.ts:50` | بله | دارد | 0 |
| 14 | GET | `/activities/plans/:id/stats` | `stats` | `ActivityPlanController` | `src/modules/activities/controllers/activityPlan.controller.ts:65` | بله | دارد | 0 |
| 15 | GET | `/activities/catalog` | `list` | `ActivityTemplateController` | `src/modules/activities/controllers/activityTemplate.controller.ts:15` | بله | دارد | 1 |
| 16 | GET | `/admin/analytics/summary` | `summary` | `AdminAnalyticsController` | `src/modules/admin-analytics/controllers/admin-analytics.controller.ts:28` | بله | دارد | 0 |
| 17 | GET | `/admin/overview` | `overview` | `AdminOverviewController` | `src/modules/admin-overview/controllers/admin-overview.controller.ts:40` | بله | دارد | 0 |
| 18 | GET | `/admin/overview/trend` | `trend` | `AdminOverviewController` | `src/modules/admin-overview/controllers/admin-overview.controller.ts:49` | بله | دارد | 0 |
| 19 | GET | `/admin/overview/health` | `health` | `AdminOverviewController` | `src/modules/admin-overview/controllers/admin-overview.controller.ts:58` | بله | دارد | 0 |
| 20 | POST | `/auth/password/change` | `change` | `AccountPasswordController` | `src/modules/admin-users/controllers/account-password.controller.ts:42` | بله | دارد | 0 |
| 21 | POST | `/auth/password/reset` | `complete` | `AccountPasswordController` | `src/modules/admin-users/controllers/account-password.controller.ts:58` | بله | دارد | 0 |
| 22 | GET | `/admin/users/:user_id` | `detail` | `AdminUserDetailController` | `src/modules/admin-users/controllers/admin-user-detail.controller.ts:45` | بله | دارد | 0 |
| 23 | GET | `/admin/users/:user_id/health` | `health` | `AdminUserDetailController` | `src/modules/admin-users/controllers/admin-user-detail.controller.ts:58` | بله | دارد | 0 |
| 24 | GET | `/admin/users` | `list` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:70` | بله | دارد | 0 |
| 25 | POST | `/admin/users` | `create` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:80` | بله | دارد | 0 |
| 26 | PATCH | `/admin/users/:user_id/role` | `updateRole` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:91` | بله | دارد | 0 |
| 27 | PATCH | `/admin/users/:user_id/status` | `setStatus` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:103` | بله | دارد | 0 |
| 28 | POST | `/admin/users/:user_id/password-reset` | `requestPasswordReset` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:115` | بله | دارد | 0 |
| 29 | POST | `/admin/users/:user_id/temporary-password` | `issueTemporaryPassword` | `AdminUsersController` | `src/modules/admin-users/controllers/admin-users.controller.ts:130` | بله | دارد | 0 |
| 30 | GET | `/admin/verifications` | `queue` | `AdminVerificationController` | `src/modules/admin-verification/controllers/adminVerification.controller.ts:44` | بله | دارد | 0 |
| 31 | POST | `/admin/verifications/:entity_type/:entity_id/approve` | `approve` | `AdminVerificationController` | `src/modules/admin-verification/controllers/adminVerification.controller.ts:57` | بله | دارد | 0 |
| 32 | POST | `/admin/verifications/:entity_type/:entity_id/reject` | `reject` | `AdminVerificationController` | `src/modules/admin-verification/controllers/adminVerification.controller.ts:75` | بله | دارد | 0 |
| 33 | GET | `/admin/audit` | `list` | `AdminAuditController` | `src/modules/audit/controllers/admin-audit.controller.ts:43` | بله | دارد | 0 |
| 34 | POST | `/admin/audit/export` | `export` | `AdminAuditController` | `src/modules/audit/controllers/admin-audit.controller.ts:53` | بله | دارد | 0 |
| 35 | POST | `/auth/dev-login` | `devLogin` | `AuthController` | `src/modules/auth/auth.controller.ts:43` | بله | دارد | 1 |
| 36 | POST | `/auth/phone/request-otp` | `requestOtp` | `AuthController` | `src/modules/auth/auth.controller.ts:55` | بله | دارد | 1 |
| 37 | POST | `/auth/phone/verify-otp` | `verifyOtp` | `AuthController` | `src/modules/auth/auth.controller.ts:61` | بله | دارد | 1 |
| 38 | POST | `/auth/register/patient` | `registerPatient` | `AuthController` | `src/modules/auth/auth.controller.ts:73` | بله | دارد | 1 |
| 39 | POST | `/auth/register/pharmacist` | `registerPharmacist` | `AuthController` | `src/modules/auth/auth.controller.ts:79` | بله | دارد | 0 |
| 40 | POST | `/auth/login` | `login` | `AuthController` | `src/modules/auth/auth.controller.ts:85` | بله | دارد | 0 |
| 41 | POST | `/auth/refresh` | `refresh` | `AuthController` | `src/modules/auth/auth.controller.ts:106` | بله | دارد | 2 |
| 42 | GET | `/auth/me` | `me` | `AuthController` | `src/modules/auth/auth.controller.ts:118` | بله | دارد | 2 |
| 43 | POST | `/auth/accept-terms` | `acceptTerms` | `AuthController` | `src/modules/auth/auth.controller.ts:144` | بله | دارد | 0 |
| 44 | PATCH | `/auth/profile` | `updateUserProfile` | `AuthController` | `src/modules/auth/auth.controller.ts:159` | بله | دارد | 0 |
| 45 | PATCH | `/auth/onboarding-status` | `updateOnboardingStatus` | `AuthController` | `src/modules/auth/auth.controller.ts:177` | بله | دارد | 1 |
| 46 | POST | `/auth/logout` | `logout` | `AuthController` | `src/modules/auth/auth.controller.ts:188` | بله | دارد | 1 |
| 47 | POST | `/user/devices` | `register` | `UserDeviceController` | `src/modules/auth/controllers/user-device.controller.ts:15` | بله | دارد | 0 |
| 48 | GET | `/auth/settings` | `read` | `UserSettingsController` | `src/modules/auth/controllers/user-settings.controller.ts:27` | بله | دارد | 1 |
| 49 | PATCH | `/auth/settings` | `update` | `UserSettingsController` | `src/modules/auth/controllers/user-settings.controller.ts:36` | بله | دارد | 1 |
| 50 | GET | `/connections` | `list` | `ConnectionController` | `src/modules/connection/controllers/connection.controller.ts:36` | بله | دارد | 1 |
| 51 | GET | `/connections/:id` | `getById` | `ConnectionController` | `src/modules/connection/controllers/connection.controller.ts:64` | بله | دارد | 1 |
| 52 | PATCH | `/connections/:id/permissions` | `updatePermissions` | `ConnectionController` | `src/modules/connection/controllers/connection.controller.ts:79` | بله | دارد | 1 |
| 53 | DELETE | `/connections/:id` | `revoke` | `ConnectionController` | `src/modules/connection/controllers/connection.controller.ts:98` | بله | دارد | 1 |
| 54 | POST | `/connection-requests` | `create` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:53` | بله | دارد | 1 |
| 55 | GET | `/connection-requests/lookup` | `lookup` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:74` | بله | دارد | 1 |
| 56 | GET | `/connection-requests/:id` | `getById` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:92` | بله | دارد | 1 |
| 57 | POST | `/connection-requests/:id/regenerate` | `regenerate` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:120` | بله | دارد | 1 |
| 58 | DELETE | `/connection-requests/:id` | `revoke` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:138` | بله | دارد | 1 |
| 59 | POST | `/connection-requests/:id/accept` | `accept` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:160` | بله | دارد | 1 |
| 60 | POST | `/connection-requests/:id/reject` | `reject` | `ConnectionRequestController` | `src/modules/connection/controllers/connectionRequest.controller.ts:210` | بله | دارد | 1 |
| 61 | GET | `/account/consents` | `list` | `ConsentsController` | `src/modules/consents/controllers/consents.controller.ts:29` | بله | دارد | 1 |
| 62 | PUT | `/account/consents` | `update` | `ConsentsController` | `src/modules/consents/controllers/consents.controller.ts:44` | بله | دارد | 1 |
| 63 | GET | `/content/admin/articles` | `list` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:95` | بله | دارد | 0 |
| 64 | POST | `/content/admin/articles` | `create` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:121` | بله | دارد | 0 |
| 65 | GET | `/content/admin/articles/:id` | `detail` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:133` | بله | دارد | 0 |
| 66 | POST | `/content/admin/articles/:id` | `update` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:140` | بله | دارد | 0 |
| 67 | POST | `/content/admin/articles/:id/status` | `status` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:157` | بله | دارد | 0 |
| 68 | POST | `/content/admin/articles/:id/schedule` | `schedule` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:180` | بله | دارد | 0 |
| 69 | POST | `/content/admin/articles/:id/quality-gate` | `gate` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:196` | بله | دارد | 0 |
| 70 | POST | `/content/admin/publications/run` | `runPublications` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:205` | بله | دارد | 0 |
| 71 | GET | `/content/admin/articles/:id/audience-rules` | `rulesFor` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:218` | بله | دارد | 0 |
| 72 | POST | `/content/admin/articles/:id/audience-rules` | `upsertRule` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:228` | بله | دارد | 0 |
| 73 | POST | `/content/admin/audience-rules/validate` | `validateRule` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:254` | بله | دارد | 0 |
| 74 | GET | `/content/admin/ranking-config` | `rankingConfig` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:266` | بله | دارد | 0 |
| 75 | POST | `/content/admin/ranking-config` | `updateRankingConfig` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:274` | بله | دارد | 0 |
| 76 | DELETE | `/content/admin/audience-rules/:rule_id` | `removeRule` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:288` | بله | دارد | 0 |
| 77 | POST | `/content/admin/audience-rules/estimate` | `estimate` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:297` | بله | دارد | 0 |
| 78 | GET | `/content/admin/articles/:id/audience-estimate` | `estimateForArticle` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:309` | بله | دارد | 0 |
| 79 | POST | `/content/admin/articles/:id/preview-as-user` | `preview` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:323` | بله | دارد | 0 |
| 80 | GET | `/content/admin/articles/:id/slots` | `slotsFor` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:348` | بله | دارد | 0 |
| 81 | POST | `/content/admin/articles/:id/slots` | `upsertSlot` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:353` | بله | دارد | 0 |
| 82 | DELETE | `/content/admin/slots/:slot_id` | `removeSlot` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:377` | بله | دارد | 0 |
| 83 | GET | `/content/admin/actions` | `actions` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:386` | بله | دارد | 0 |
| 84 | POST | `/content/admin/actions` | `createAction` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:391` | بله | دارد | 0 |
| 85 | GET | `/content/admin/articles/:id/products` | `productsFor` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:403` | بله | دارد | 0 |
| 86 | POST | `/content/admin/articles/:id/products` | `attachProduct` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:408` | بله | دارد | 0 |
| 87 | DELETE | `/content/admin/products/:product_id` | `removeProduct` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:430` | بله | دارد | 0 |
| 88 | GET | `/content/admin/taxonomy/limits` | `limits` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:441` | بله | دارد | 0 |
| 89 | GET | `/content/admin/topics` | `topics` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:446` | بله | دارد | 0 |
| 90 | POST | `/content/admin/topics` | `createTopic` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:451` | بله | دارد | 0 |
| 91 | POST | `/content/admin/topics/:id` | `updateTopic` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:460` | بله | دارد | 0 |
| 92 | DELETE | `/content/admin/topics/:id` | `removeTopic` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:474` | بله | دارد | 0 |
| 93 | GET | `/content/admin/tags` | `tags` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:483` | بله | دارد | 0 |
| 94 | POST | `/content/admin/tags` | `createTag` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:488` | بله | دارد | 0 |
| 95 | GET | `/content/admin/health-goals` | `goals` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:494` | بله | دارد | 0 |
| 96 | POST | `/content/admin/health-goals` | `createGoal` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:499` | بله | دارد | 0 |
| 97 | GET | `/content/admin/treatment-stages` | `stages` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:505` | بله | دارد | 0 |
| 98 | POST | `/content/admin/treatment-stages` | `createStage` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:510` | بله | دارد | 0 |
| 99 | GET | `/content/admin/journeys` | `journeysList` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:521` | بله | دارد | 0 |
| 100 | POST | `/content/admin/journeys` | `createJourney` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:526` | بله | دارد | 0 |
| 101 | GET | `/content/admin/journeys/:id` | `journeyDetail` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:535` | بله | دارد | 0 |
| 102 | POST | `/content/admin/journeys/:id/steps` | `addJourneyStep` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:540` | بله | دارد | 0 |
| 103 | POST | `/content/admin/journeys/:id/publish` | `publishJourney` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:554` | بله | دارد | 0 |
| 104 | GET | `/content/admin/articles/:id/audit` | `auditTrail` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:571` | بله | دارد | 0 |
| 105 | GET | `/content/admin/articles/:id/analytics` | `analytics` | `ContentAdminController` | `src/modules/content/controllers/content-admin.controller.ts:581` | بله | دارد | 0 |
| 106 | GET | `/content/admin/campaigns` | `list` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:59` | بله | دارد | 0 |
| 107 | POST | `/content/admin/campaigns` | `create` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:74` | بله | دارد | 0 |
| 108 | GET | `/content/admin/campaigns/:id` | `detail` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:85` | بله | دارد | 0 |
| 109 | POST | `/content/admin/campaigns/:id` | `update` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:90` | بله | دارد | 0 |
| 110 | POST | `/content/admin/campaigns/:id/schedule` | `schedule` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:100` | بله | دارد | 0 |
| 111 | POST | `/content/admin/campaigns/:id/status` | `status` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:113` | بله | دارد | 0 |
| 112 | GET | `/content/admin/campaigns/:id/audience-rules` | `rulesFor` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:133` | بله | دارد | 0 |
| 113 | POST | `/content/admin/campaigns/:id/audience-rules` | `upsertRule` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:138` | بله | دارد | 0 |
| 114 | POST | `/content/admin/campaigns/:id/preview-as-user` | `preview` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:164` | بله | دارد | 0 |
| 115 | GET | `/content/admin/campaigns/:id/analytics` | `analytics` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:179` | بله | دارد | 0 |
| 116 | POST | `/content/admin/campaigns/activation/run` | `runActivation` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:189` | بله | دارد | 0 |
| 117 | POST | `/content/admin/campaigns/:id/audience-estimate` | `estimate` | `ContentCampaignAdminController` | `src/modules/content/controllers/content-campaign-admin.controller.ts:200` | بله | دارد | 0 |
| 118 | GET | `/content/campaigns/for-me` | `forMe` | `ContentCampaignController` | `src/modules/content/controllers/content-campaign.controller.ts:46` | بله | دارد | 1 |
| 119 | POST | `/content/campaigns/:id/impression` | `impression` | `ContentCampaignController` | `src/modules/content/controllers/content-campaign.controller.ts:60` | بله | دارد | 1 |
| 120 | POST | `/content/campaigns/:id/interaction` | `interact` | `ContentCampaignController` | `src/modules/content/controllers/content-campaign.controller.ts:78` | بله | دارد | 1 |
| 121 | GET | `/content/admin/segments` | `list` | `ContentSegmentAdminController` | `src/modules/content/controllers/content-segment-admin.controller.ts:46` | بله | دارد | 0 |
| 122 | POST | `/content/admin/segments` | `upsert` | `ContentSegmentAdminController` | `src/modules/content/controllers/content-segment-admin.controller.ts:59` | بله | دارد | 0 |
| 123 | GET | `/content/admin/segments/:id` | `detail` | `ContentSegmentAdminController` | `src/modules/content/controllers/content-segment-admin.controller.ts:70` | بله | دارد | 0 |
| 124 | POST | `/content/admin/segments/:id/estimate` | `estimate` | `ContentSegmentAdminController` | `src/modules/content/controllers/content-segment-admin.controller.ts:78` | بله | دارد | 0 |
| 125 | DELETE | `/content/admin/segments/:id` | `remove` | `ContentSegmentAdminController` | `src/modules/content/controllers/content-segment-admin.controller.ts:93` | بله | دارد | 0 |
| 126 | GET | `/content/for-me` | `forMe` | `ContentController` | `src/modules/content/controllers/content.controller.ts:66` | بله | دارد | 1 |
| 127 | GET | `/content/articles` | `listArticles` | `ContentController` | `src/modules/content/controllers/content.controller.ts:81` | بله | دارد | 1 |
| 128 | GET | `/content/articles/:id` | `detail` | `ContentController` | `src/modules/content/controllers/content.controller.ts:122` | بله | دارد | 1 |
| 129 | POST | `/content/articles/:id/impression` | `impression` | `ContentController` | `src/modules/content/controllers/content.controller.ts:140` | بله | دارد | 1 |
| 130 | POST | `/content/articles/:id/interaction` | `interact` | `ContentController` | `src/modules/content/controllers/content.controller.ts:157` | بله | دارد | 1 |
| 131 | POST | `/content/articles/:id/save` | `save` | `ContentController` | `src/modules/content/controllers/content.controller.ts:184` | بله | دارد | 1 |
| 132 | POST | `/content/articles/:id/unsave` | `unsave` | `ContentController` | `src/modules/content/controllers/content.controller.ts:195` | بله | دارد | 1 |
| 133 | POST | `/content/articles/:id/hide` | `hide` | `ContentController` | `src/modules/content/controllers/content.controller.ts:205` | بله | دارد | 1 |
| 134 | POST | `/content/articles/:id/less-like-this` | `lessLike` | `ContentController` | `src/modules/content/controllers/content.controller.ts:215` | بله | دارد | 1 |
| 135 | POST | `/content/articles/:id/feedback` | `feedback` | `ContentController` | `src/modules/content/controllers/content.controller.ts:233` | بله | دارد | 1 |
| 136 | GET | `/content/saved` | `saved` | `ContentController` | `src/modules/content/controllers/content.controller.ts:260` | بله | دارد | 1 |
| 137 | GET | `/content/preferences` | `myPreferences` | `ContentController` | `src/modules/content/controllers/content.controller.ts:272` | بله | دارد | 0 |
| 138 | PUT | `/content/preferences` | `replacePreferences` | `ContentController` | `src/modules/content/controllers/content.controller.ts:282` | بله | دارد | 0 |
| 139 | GET | `/content/settings` | `settings` | `ContentController` | `src/modules/content/controllers/content.controller.ts:296` | بله | دارد | 1 |
| 140 | POST | `/content/settings` | `updateSettings` | `ContentController` | `src/modules/content/controllers/content.controller.ts:301` | بله | دارد | 1 |
| 141 | GET | `/content/journeys` | `journeyShelf` | `ContentController` | `src/modules/content/controllers/content.controller.ts:313` | بله | دارد | 1 |
| 142 | GET | `/content/journeys/active` | `activeJourneys` | `ContentController` | `src/modules/content/controllers/content.controller.ts:326` | بله | دارد | 1 |
| 143 | GET | `/content/journeys/:id` | `journey` | `ContentController` | `src/modules/content/controllers/content.controller.ts:331` | بله | دارد | 1 |
| 144 | POST | `/content/journeys/:id/start` | `startJourney` | `ContentController` | `src/modules/content/controllers/content.controller.ts:346` | بله | دارد | 1 |
| 145 | POST | `/content/journeys/progress` | `completeStep` | `ContentController` | `src/modules/content/controllers/content.controller.ts:355` | بله | دارد | 1 |
| 146 | GET | `/doctor/patients` | `list` | `DoctorPatientsController` | `src/modules/doctor/controllers/doctorPatients.controller.ts:55` | بله | دارد | 0 |
| 147 | GET | `/doctor/patients/:patientId/overview` | `overview` | `DoctorPatientsController` | `src/modules/doctor/controllers/doctorPatients.controller.ts:74` | بله | دارد | 0 |
| 148 | GET | `/health/connector` | `status` | `HealthConnectionController` | `src/modules/health-connection/controllers/healthConnection.controller.ts:47` | بله | دارد | 1 |
| 149 | PATCH | `/health/connector` | `patch` | `HealthConnectionController` | `src/modules/health-connection/controllers/healthConnection.controller.ts:56` | بله | دارد | 1 |
| 150 | POST | `/health/observations` | `ingest` | `HealthConnectionController` | `src/modules/health-connection/controllers/healthConnection.controller.ts:80` | بله | دارد | 0 |
| 151 | GET | `/health/observations` | `list` | `HealthConnectionController` | `src/modules/health-connection/controllers/healthConnection.controller.ts:101` | بله | دارد | 0 |
| 152 | DELETE | `/health/connector/:provider` | `disconnect` | `HealthConnectionController` | `src/modules/health-connection/controllers/healthConnection.controller.ts:117` | بله | دارد | 1 |
| 153 | GET | `/measurement/analytics/trend` | `getTrend` | `MeasurementAnalyticsController` | `src/modules/measurement/controllers/measurementAnalytics.controller.ts:31` | بله | دارد | 0 |
| 154 | GET | `/measurement/catalog` | `list` | `MeasurementCatalogController` | `src/modules/measurement/controllers/measurementCatalog.controller.ts:16` | بله | دارد | 1 |
| 155 | GET | `/measurement/catalog/popular` | `popular` | `MeasurementCatalogController` | `src/modules/measurement/controllers/measurementCatalog.controller.ts:22` | بله | دارد | 0 |
| 156 | GET | `/measurement/catalog/search` | `search` | `MeasurementCatalogController` | `src/modules/measurement/controllers/measurementCatalog.controller.ts:28` | بله | دارد | 1 |
| 157 | POST | `/measurement/plans` | `create` | `MeasurementPlanController` | `src/modules/measurement/controllers/measurementPlan.controller.ts:25` | بله | دارد | 1 |
| 158 | GET | `/measurement/plans` | `list` | `MeasurementPlanController` | `src/modules/measurement/controllers/measurementPlan.controller.ts:39` | بله | دارد | 0 |
| 159 | POST | `/measurement/records` | `create` | `MeasurementRecordController` | `src/modules/measurement/controllers/measurementRecord.controller.ts:34` | بله | دارد | 1 |
| 160 | GET | `/measurement/records` | `list` | `MeasurementRecordController` | `src/modules/measurement/controllers/measurementRecord.controller.ts:48` | بله | دارد | 0 |
| 161 | GET | `/measurement/records/:id` | `get` | `MeasurementRecordController` | `src/modules/measurement/controllers/measurementRecord.controller.ts:61` | بله | دارد | 0 |
| 162 | GET | `/medication/my/interactions/:medicationId` | `check` | `DrugInteractionController` | `src/modules/medication/controllers/drugInteraction.controller.ts:29` | بله | دارد | 0 |
| 163 | GET | `/conditions` | `search` | `MedicalConditionController` | `src/modules/medication/controllers/medicalCondition.controller.ts:14` | بله | دارد | 1 |
| 164 | GET | `/medication/catalog` | `listMedications` | `MedicationCatalogController` | `src/modules/medication/controllers/medicationCatalog.controller.ts:32` | بله | دارد | 1 |
| 165 | GET | `/medication/catalog/:medicationId` | `getMedication` | `MedicationCatalogController` | `src/modules/medication/controllers/medicationCatalog.controller.ts:39` | بله | دارد | 0 |
| 166 | POST | `/medication/catalog` | `createMedication` | `MedicationCatalogController` | `src/modules/medication/controllers/medicationCatalog.controller.ts:46` | بله | دارد | 0 |
| 167 | PATCH | `/medication/catalog/:medicationId` | `updateMedication` | `MedicationCatalogController` | `src/modules/medication/controllers/medicationCatalog.controller.ts:53` | بله | دارد | 0 |
| 168 | DELETE | `/medication/catalog/:medicationId` | `deleteMedication` | `MedicationCatalogController` | `src/modules/medication/controllers/medicationCatalog.controller.ts:62` | بله | دارد | 0 |
| 169 | GET | `/medication/my/intake-logs/:patientMedicationId` | `listLogs` | `MedicationIntakeController` | `src/modules/medication/controllers/medicationIntake.controller.ts:34` | بله | دارد | 0 |
| 170 | POST | `/medication/my/intake` | `record` | `MedicationIntakeController` | `src/modules/medication/controllers/medicationIntake.controller.ts:51` | بله | دارد | 0 |
| 171 | POST | `/medication/my/inventory` | `upsert` | `MedicationInventoryController` | `src/modules/medication/controllers/medicationInventory.controller.ts:36` | بله | دارد | 1 |
| 172 | GET | `/medication/my/inventory/:patientMedicationId` | `get` | `MedicationInventoryController` | `src/modules/medication/controllers/medicationInventory.controller.ts:52` | بله | دارد | 1 |
| 173 | PATCH | `/medication/my/inventory/:patientMedicationId/settings` | `updateSettings` | `MedicationInventoryController` | `src/modules/medication/controllers/medicationInventory.controller.ts:67` | بله | دارد | 1 |
| 174 | POST | `/medication/my/inventory/:patientMedicationId/events` | `applyEvent` | `MedicationInventoryController` | `src/modules/medication/controllers/medicationInventory.controller.ts:83` | بله | دارد | 1 |
| 175 | GET | `/medication/my/inventory/:patientMedicationId/events` | `listEvents` | `MedicationInventoryController` | `src/modules/medication/controllers/medicationInventory.controller.ts:99` | بله | دارد | 1 |
| 176 | POST | `/medication/my/plans/schedule-preview` | `schedulePreview` | `MedicationPlanController` | `src/modules/medication/controllers/medicationPlan.controller.ts:40` | بله | دارد | 1 |
| 177 | GET | `/medication/my/plans` | `list` | `MedicationPlanController` | `src/modules/medication/controllers/medicationPlan.controller.ts:73` | بله | دارد | 1 |
| 178 | POST | `/medication/my/plans` | `create` | `MedicationPlanController` | `src/modules/medication/controllers/medicationPlan.controller.ts:89` | بله | دارد | 1 |
| 179 | PATCH | `/medication/my/plans/:planId` | `update` | `MedicationPlanController` | `src/modules/medication/controllers/medicationPlan.controller.ts:106` | بله | دارد | 1 |
| 180 | DELETE | `/medication/my/plans/:planId` | `delete` | `MedicationPlanController` | `src/modules/medication/controllers/medicationPlan.controller.ts:125` | بله | دارد | 1 |
| 181 | GET | `/medication/my` | `list` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:38` | بله | دارد | 1 |
| 182 | POST | `/medication/my` | `create` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:54` | بله | دارد | 1 |
| 183 | GET | `/medication/my/:patientMedicationId` | `get` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:69` | بله | دارد | 1 |
| 184 | GET | `/medication/my/:patientMedicationId/adherence` | `getAdherence` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:84` | بله | دارد | 0 |
| 185 | PATCH | `/medication/my/:patientMedicationId` | `update` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:99` | بله | دارد | 1 |
| 186 | DELETE | `/medication/my/:patientMedicationId` | `delete` | `PatientMedicationController` | `src/modules/medication/controllers/patientMedication.controller.ts:115` | بله | دارد | 0 |
| 187 | GET | `/medication/stats` | `getDashboardStats` | `PharmacyMedicationController` | `src/modules/medication/controllers/pharmacyMedication.controller.ts:29` | بله | دارد | 0 |
| 188 | GET | `/medication/pharmacy/analytics` | `getPharmacyAnalytics` | `PharmacyMedicationController` | `src/modules/medication/controllers/pharmacyMedication.controller.ts:42` | بله | دارد | 0 |
| 189 | PATCH | `/medication/pharmacy/inventory/:id` | `updateStock` | `PharmacyMedicationController` | `src/modules/medication/controllers/pharmacyMedication.controller.ts:57` | بله | دارد | 0 |
| 190 | POST | `/medication/my/refill-requests` | `create` | `RefillRequestController` | `src/modules/medication/controllers/refillRequest.controller.ts:23` | بله | دارد | 0 |
| 191 | GET | `/medication-adherence/:patientMedicationId/summary` | `getSummary` | `MedicationAdherenceController` | `src/modules/medication-adherence/controllers/medicationAdherence.controller.ts:32` | بله | دارد | 0 |
| 192 | GET | `/medication-adherence/:patientMedicationId/timeline` | `getTimeline` | `MedicationAdherenceController` | `src/modules/medication-adherence/controllers/medicationAdherence.controller.ts:42` | بله | دارد | 0 |
| 193 | GET | `/medication-adherence/:patientMedicationId/weekly-report` | `getWeeklyReport` | `MedicationAdherenceController` | `src/modules/medication-adherence/controllers/medicationAdherence.controller.ts:53` | بله | دارد | 0 |
| 194 | GET | `/medication-adherence/:patientMedicationId/monthly-report` | `getMonthlyReport` | `MedicationAdherenceController` | `src/modules/medication-adherence/controllers/medicationAdherence.controller.ts:62` | بله | دارد | 0 |
| 195 | GET | `/medication-adherence/:patientMedicationId/status-counts` | `getStatusCounts` | `MedicationAdherenceController` | `src/modules/medication-adherence/controllers/medicationAdherence.controller.ts:71` | بله | دارد | 0 |
| 196 | GET | `/notifications/unread-count` | `getUnreadCount` | `NotificationController` | `src/modules/notification/controllers/notification.controller.ts:59` | بله | دارد | 1 |
| 197 | GET | `/notifications` | `findAll` | `NotificationController` | `src/modules/notification/controllers/notification.controller.ts:66` | بله | دارد | 1 |
| 198 | GET | `/notifications/:id` | `findOne` | `NotificationController` | `src/modules/notification/controllers/notification.controller.ts:80` | بله | دارد | 0 |
| 199 | PUT | `/notifications/:id/status` | `updateStatus` | `NotificationController` | `src/modules/notification/controllers/notification.controller.ts:103` | بله | دارد | 0 |
| 200 | PUT | `/notifications/:id/read` | `markAsRead` | `NotificationController` | `src/modules/notification/controllers/notification.controller.ts:124` | بله | دارد | 1 |
| 201 | GET | `/admin/notifications/channel-status` | `channelStatus` | `NotificationAdminController` | `src/modules/notification/controllers/notificationAdmin.controller.ts:34` | بله | دارد | 0 |
| 202 | POST | `/admin/notifications` | `create` | `NotificationAdminController` | `src/modules/notification/controllers/notificationAdmin.controller.ts:47` | بله | دارد | 0 |
| 203 | GET | `/notifications/preferences/me` | `getMyPreferences` | `NotificationPreferencesController` | `src/modules/notification/controllers/notificationPreferences.controller.ts:25` | بله | دارد | 1 |
| 204 | PUT | `/notifications/preferences/me` | `updateMyPreferences` | `NotificationPreferencesController` | `src/modules/notification/controllers/notificationPreferences.controller.ts:34` | بله | دارد | 1 |
| 205 | POST | `/admin/organizations` | `create` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:44` | بله | دارد | 0 |
| 206 | GET | `/admin/organizations` | `list` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:51` | بله | دارد | 0 |
| 207 | GET | `/admin/organizations/:org_id/members` | `listMembers` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:60` | بله | دارد | 0 |
| 208 | POST | `/admin/organizations/:org_id/members` | `addMember` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:67` | بله | دارد | 0 |
| 209 | PATCH | `/admin/organizations/:org_id/members/:member_id/status` | `setStatus` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:78` | بله | دارد | 0 |
| 210 | DELETE | `/admin/organizations/:org_id/members/:member_id` | `remove` | `OrganizationController` | `src/modules/organization/controllers/organization.controller.ts:90` | بله | دارد | 0 |
| 211 | GET | `/admin/pharmacies` | `list` | `AdminPharmaciesController` | `src/modules/pharmacy/controllers/admin-pharmacies.controller.ts:27` | بله | دارد | 0 |
| 212 | POST | `/pharmacy/branch` | `createBranch` | `PharmacyBranchController` | `src/modules/pharmacy/controllers/pharmacy-branch.controller.ts:33` | بله | دارد | 0 |
| 213 | GET | `/pharmacy/branch/by-pharmacy/:pharmacy_id` | `listBranchesByPharmacy` | `PharmacyBranchController` | `src/modules/pharmacy/controllers/pharmacy-branch.controller.ts:43` | بله | دارد | 0 |
| 214 | GET | `/pharmacy/connections` | `list` | `PharmacyConnectionsController` | `src/modules/pharmacy/controllers/pharmacy-connections.controller.ts:66` | بله | دارد | 0 |
| 215 | GET | `/pharmacy/customers` | `list` | `PharmacyCustomerController` | `src/modules/pharmacy/controllers/pharmacy-customer.controller.ts:44` | بله | دارد | 0 |
| 216 | GET | `/pharmacy/customers/:patientId` | `get` | `PharmacyCustomerController` | `src/modules/pharmacy/controllers/pharmacy-customer.controller.ts:60` | بله | دارد | 0 |
| 217 | GET | `/pharmacy/dashboard` | `get` | `PharmacyDashboardController` | `src/modules/pharmacy/controllers/pharmacy-dashboard.controller.ts:37` | بله | دارد | 0 |
| 218 | GET | `/pharmacy/medication-interactions` | `check` | `PharmacyMedicationInteractionsController` | `src/modules/pharmacy/controllers/pharmacy-medication-interactions.controller.ts:46` | بله | دارد | 0 |
| 219 | POST | `/pharmacy/prescription` | `createPrescription` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:54` | بله | دارد | 0 |
| 220 | GET | `/pharmacy/prescription/:prescription_id` | `getPrescriptionById` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:67` | بله | دارد | 0 |
| 221 | PATCH | `/pharmacy/prescription/:prescription_id/status` | `updatePrescriptionStatus` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:82` | بله | دارد | 0 |
| 222 | PATCH | `/pharmacy/prescription/:prescription_id/approve` | `approvePrescription` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:99` | بله | دارد | 0 |
| 223 | PATCH | `/pharmacy/prescription/:prescription_id/reject` | `rejectPrescription` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:111` | بله | دارد | 0 |
| 224 | PATCH | `/pharmacy/prescription/:prescription_id/confirm` | `confirmPrescriptionByPatient` | `PharmacyPrescriptionController` | `src/modules/pharmacy/controllers/pharmacy-prescription.controller.ts:128` | بله | دارد | 0 |
| 225 | GET | `/pharmacy/staff` | `roster` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:75` | بله | دارد | 0 |
| 226 | POST | `/pharmacy/staff/invite` | `invite` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:85` | بله | دارد | 0 |
| 227 | POST | `/pharmacy/staff/invites/:inviteId/revoke` | `revoke` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:102` | بله | دارد | 0 |
| 228 | POST | `/pharmacy/staff/invites/accept` | `accept` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:115` | بله | دارد | 0 |
| 229 | PATCH | `/pharmacy/staff/:memberId/status` | `setStatus` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:132` | بله | دارد | 0 |
| 230 | DELETE | `/pharmacy/staff/:memberId` | `remove` | `PharmacyStaffController` | `src/modules/pharmacy/controllers/pharmacy-staff.controller.ts:151` | بله | دارد | 0 |
| 231 | POST | `/pharmacy` | `createPharmacy` | `PharmacyController` | `src/modules/pharmacy/controllers/pharmacy.controller.ts:37` | بله | دارد | 0 |
| 232 | PATCH | `/pharmacy/:pharmacy_id` | `updatePharmacy` | `PharmacyController` | `src/modules/pharmacy/controllers/pharmacy.controller.ts:47` | بله | دارد | 0 |
| 233 | GET | `/pharmacy/me` | `myPharmacy` | `PharmacyController` | `src/modules/pharmacy/controllers/pharmacy.controller.ts:66` | بله | دارد | 0 |
| 234 | GET | `/pharmacy` | `list` | `PharmacyController` | `src/modules/pharmacy/controllers/pharmacy.controller.ts:78` | بله | دارد | 0 |
| 235 | GET | `/patient/prescriptions/my` | `getMyPrescriptions` | `PatientPrescriptionController` | `src/modules/prescription/controllers/PatientPrescription.controller.ts:22` | بله | دارد | 0 |
| 236 | GET | `/patient/prescriptions/:id` | `getPatientPrescription` | `PatientPrescriptionController` | `src/modules/prescription/controllers/PatientPrescription.controller.ts:28` | بله | دارد | 0 |
| 237 | POST | `/patient/prescriptions/:id/accept` | `acceptPrescription` | `PatientPrescriptionController` | `src/modules/prescription/controllers/PatientPrescription.controller.ts:40` | بله | دارد | 0 |
| 238 | POST | `/pharmacist/prescriptions` | `createPrescription` | `PharmacistPrescriptionController` | `src/modules/prescription/controllers/pharmacistPrescription.controller.ts:32` | بله | دارد | 0 |
| 239 | GET | `/pharmacist/prescriptions/search` | `searchPharmacistPrescriptions` | `PharmacistPrescriptionController` | `src/modules/prescription/controllers/pharmacistPrescription.controller.ts:41` | بله | دارد | 0 |
| 240 | GET | `/pharmacist/prescriptions/:id` | `getPharmacistPrescription` | `PharmacistPrescriptionController` | `src/modules/prescription/controllers/pharmacistPrescription.controller.ts:59` | بله | دارد | 0 |
| 241 | POST | `/pharmacist/refills/detect` | `detectRefills` | `PharmacistRefillController` | `src/modules/prescription/controllers/pharmacistRefill.controller.ts:33` | بله | دارد | 0 |
| 242 | GET | `/pharmacist/refills` | `getRefills` | `PharmacistRefillController` | `src/modules/prescription/controllers/pharmacistRefill.controller.ts:41` | بله | دارد | 0 |
| 243 | POST | `/pharmacist/refills/:id/approve` | `approveRefill` | `PharmacistRefillController` | `src/modules/prescription/controllers/pharmacistRefill.controller.ts:52` | بله | دارد | 0 |
| 244 | POST | `/pharmacist/refills/:id/reject` | `rejectRefill` | `PharmacistRefillController` | `src/modules/prescription/controllers/pharmacistRefill.controller.ts:66` | بله | دارد | 0 |
| 245 | POST | `/pharmacist/refills/:id/fulfill` | `fulfillRefill` | `PharmacistRefillController` | `src/modules/prescription/controllers/pharmacistRefill.controller.ts:80` | بله | دارد | 0 |
| 246 | GET | `/pharmacist/favorite-medications` | `list` | `PharmacistFavoriteMedicationController` | `src/modules/prescription-productivity/controllers/pharmacistFavoriteMedication.controller.ts:42` | بله | دارد | 0 |
| 247 | POST | `/pharmacist/favorite-medications` | `add` | `PharmacistFavoriteMedicationController` | `src/modules/prescription-productivity/controllers/pharmacistFavoriteMedication.controller.ts:50` | بله | دارد | 0 |
| 248 | DELETE | `/pharmacist/favorite-medications/:medicationId` | `remove` | `PharmacistFavoriteMedicationController` | `src/modules/prescription-productivity/controllers/pharmacistFavoriteMedication.controller.ts:60` | بله | دارد | 0 |
| 249 | GET | `/pharmacist/prescription-templates` | `list` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:52` | بله | دارد | 0 |
| 250 | POST | `/pharmacist/prescription-templates` | `create` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:63` | بله | دارد | 0 |
| 251 | PATCH | `/pharmacist/prescription-templates/:templateId` | `update` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:72` | بله | دارد | 0 |
| 252 | POST | `/pharmacist/prescription-templates/:templateId/duplicate` | `duplicate` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:82` | بله | دارد | 0 |
| 253 | POST | `/pharmacist/prescription-templates/:templateId/archive` | `archive` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:92` | بله | دارد | 0 |
| 254 | POST | `/pharmacist/prescription-templates/:templateId/favorite` | `setFavorite` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:101` | بله | دارد | 0 |
| 255 | POST | `/pharmacist/prescription-templates/:templateId/use` | `markUsed` | `PharmacistPrescriptionTemplateController` | `src/modules/prescription-productivity/controllers/pharmacistPrescriptionTemplate.controller.ts:115` | بله | دارد | 0 |
| 256 | GET | `/progress/share-view/granted` | `granted` | `ProgressShareViewController` | `src/modules/progress/controllers/progress-share-view.controller.ts:46` | بله | دارد | 1 |
| 257 | GET | `/progress/share-view/aggregate` | `aggregate` | `ProgressShareViewController` | `src/modules/progress/controllers/progress-share-view.controller.ts:58` | بله | دارد | 1 |
| 258 | GET | `/progress/persons` | `persons` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:70` | بله | دارد | 1 |
| 259 | GET | `/progress/aggregate` | `aggregate` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:82` | بله | دارد | 1 |
| 260 | GET | `/progress/months` | `months` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:99` | بله | دارد | 1 |
| 261 | GET | `/progress/view-config` | `viewConfig` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:113` | بله | دارد | 1 |
| 262 | PUT | `/progress/view-config` | `updateViewConfig` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:122` | بله | دارد | 1 |
| 263 | PUT | `/progress/view-config/sections/:sectionId` | `patchSection` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:136` | بله | دارد | 1 |
| 264 | POST | `/progress/export/pdf` | `exportPdf` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:158` | بله | دارد | 1 |
| 265 | POST | `/progress/share-codes` | `createShareCode` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:177` | بله | دارد | 1 |
| 266 | GET | `/progress/share-codes` | `listShareCodes` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:198` | بله | دارد | 1 |
| 267 | POST | `/progress/share-codes/:id/revoke` | `revokeShareCode` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:207` | بله | دارد | 1 |
| 268 | POST | `/progress/share-codes/redeem` | `redeem` | `ProgressController` | `src/modules/progress/controllers/progress.controller.ts:218` | بله | دارد | 1 |
| 269 | GET | `/admin/reminders` | `findAll` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:43` | بله | دارد | 0 |
| 270 | GET | `/admin/reminders/:id` | `findOne` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:49` | بله | دارد | 0 |
| 271 | POST | `/admin/reminders/:id/trigger` | `trigger` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:55` | بله | دارد | 0 |
| 272 | PUT | `/admin/reminders/:id/cancel` | `cancel` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:66` | بله | دارد | 0 |
| 273 | DELETE | `/admin/reminders/:id` | `deleteAsCancel` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:78` | بله | دارد | 0 |
| 274 | POST | `/admin/reminders/scheduler/run-now` | `runSchedulerNow` | `AdminControlController` | `src/modules/reminder-core/controllers/adminControl.controller.ts:89` | بله | دارد | 0 |
| 275 | GET | `/reminders/performance` | `performance` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:43` | بله | دارد | 1 |
| 276 | GET | `/reminders/streak` | `streak` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:57` | بله | دارد | 1 |
| 277 | PATCH | `/reminders/occurrences/:id` | `updateOccurrence` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:69` | بله | دارد | 1 |
| 278 | POST | `/reminders` | `create` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:79` | بله | دارد | 1 |
| 279 | GET | `/reminders/today` | `today` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:85` | بله | دارد | 1 |
| 280 | GET | `/reminders/history` | `history` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:98` | بله | دارد | 1 |
| 281 | GET | `/reminders/:id` | `get` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:115` | بله | دارد | 0 |
| 282 | PATCH | `/reminders/:id` | `update` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:123` | بله | دارد | 0 |
| 283 | POST | `/reminders/:id/pause` | `pause` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:132` | بله | دارد | 0 |
| 284 | POST | `/reminders/:id/resume` | `resume` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:140` | بله | دارد | 0 |
| 285 | POST | `/reminders/:id/cancel` | `cancel` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:148` | بله | دارد | 0 |
| 286 | POST | `/reminders/occurrences/:id/complete` | `complete` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:156` | بله | دارد | 1 |
| 287 | POST | `/reminders/occurrences/:id/skip` | `skip` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:170` | بله | دارد | 1 |
| 288 | POST | `/reminders/occurrences/:id/miss` | `miss` | `ReminderController` | `src/modules/reminder-core/controllers/reminder.controller.ts:184` | بله | دارد | 0 |
| 289 | POST | `/routines/:routineId/blocks` | `create` | `CreateBlockController` | `src/modules/routine/controllers/create-block.controller.ts:21` | بله | دارد | 0 |
| 290 | POST | `/blocks/:blockId/items` | `create` | `CreateItemController` | `src/modules/routine/controllers/create-item.controller.ts:21` | بله | دارد | 0 |
| 291 | POST | `/routines` | `create` | `CreateRoutineController` | `src/modules/routine/controllers/create-routine.controller.ts:21` | بله | دارد | 0 |
| 292 | GET | `/routines/:id` | `get` | `GetRoutineController` | `src/modules/routine/controllers/get-routine.controller.ts:20` | بله | دارد | 0 |
| 293 | GET | `/routines/today` | `getToday` | `GetTodayRoutineController` | `src/modules/routine/controllers/get-today-routine.controller.ts:20` | بله | دارد | 0 |
| 294 | GET | `/account/app-lock` | `state` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:40` | بله | دارد | 1 |
| 295 | POST | `/account/app-lock/enable` | `enable` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:47` | بله | دارد | 1 |
| 296 | POST | `/account/app-lock/disable` | `disable` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:57` | بله | دارد | 1 |
| 297 | PATCH | `/account/app-lock/biometric` | `biometric` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:64` | بله | دارد | 1 |
| 298 | POST | `/account/app-lock/failure` | `failure` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:74` | بله | دارد | 1 |
| 299 | POST | `/account/app-lock/verified` | `verified` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:82` | بله | دارد | 1 |
| 300 | POST | `/account/app-lock/recovery/request` | `recoveryRequest` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:89` | بله | دارد | 1 |
| 301 | POST | `/account/app-lock/recovery/verify` | `recoveryVerify` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:97` | بله | دارد | 1 |
| 302 | POST | `/account/app-lock/recovery/reset` | `recoveryReset` | `AppLockController` | `src/modules/security/controllers/appLock.controller.ts:110` | بله | دارد | 1 |
| 303 | GET | `/admin/support/categories` | `listAll` | `SupportAdminController` | `src/modules/support/controllers/support-admin.controller.ts:106` | بله | دارد | 0 |
| 304 | POST | `/admin/support/categories` | `create` | `SupportAdminController` | `src/modules/support/controllers/support-admin.controller.ts:121` | بله | دارد | 0 |
| 305 | PATCH | `/admin/support/categories/:category_id` | `update` | `SupportAdminController` | `src/modules/support/controllers/support-admin.controller.ts:138` | بله | دارد | 0 |
| 306 | GET | `/admin/support/teams/:org_id/workload` | `workload` | `SupportAdminController` | `src/modules/support/controllers/support-admin.controller.ts:157` | بله | دارد | 0 |
| 307 | GET | `/support/categories` | `list` | `SupportCategoriesController` | `src/modules/support/controllers/support-categories.controller.ts:33` | بله | دارد | 1 |
| 308 | PATCH | `/support/tickets/:ticket_id/status` | `transition` | `SupportLifecycleController` | `src/modules/support/controllers/support-lifecycle.controller.ts:68` | بله | دارد | 0 |
| 309 | GET | `/support/tickets` | `list` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:89` | بله | دارد | 1 |
| 310 | POST | `/support/tickets` | `create` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:101` | بله | دارد | 1 |
| 311 | POST | `/support/tickets/doctor-threads` | `createDoctorThread` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:130` | بله | دارد | 0 |
| 312 | GET | `/support/tickets/:ticket_id/messages` | `messages` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:150` | بله | دارد | 1 |
| 313 | POST | `/support/tickets/:ticket_id/messages` | `postMessage` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:168` | بله | دارد | 1 |
| 314 | PATCH | `/support/tickets/:ticket_id/messages/:message_id` | `editMessage` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:192` | بله | دارد | 0 |
| 315 | DELETE | `/support/tickets/:ticket_id/messages/:message_id` | `deleteMessage` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:210` | بله | دارد | 0 |
| 316 | PATCH | `/support/tickets/:ticket_id/read` | `markRead` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:223` | بله | دارد | 0 |
| 317 | PATCH | `/support/tickets/:ticket_id/priority` | `setPriority` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:235` | بله | دارد | 0 |
| 318 | PATCH | `/support/tickets/:ticket_id/category` | `setCategory` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:254` | بله | دارد | 0 |
| 319 | PATCH | `/support/tickets/:ticket_id/assignee` | `setAssignee` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:273` | بله | دارد | 0 |
| 320 | GET | `/support/tickets/:ticket_id/customer-context` | `customerContext` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:292` | بله | دارد | 0 |
| 321 | GET | `/support/tickets/:ticket_id` | `detail` | `SupportTicketsController` | `src/modules/support/controllers/support-tickets.controller.ts:316` | بله | دارد | 1 |
| 322 | GET | `/symptoms/catalog` | `getCatalog` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:40` | بله | دارد | 1 |
| 323 | GET | `/symptoms/catalog/search` | `search` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:47` | بله | دارد | 1 |
| 324 | POST | `/symptoms/plans` | `createPlan` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:54` | بله | دارد | 1 |
| 325 | GET | `/symptoms/plans` | `listMyPlans` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:69` | بله | دارد | 0 |
| 326 | GET | `/symptoms/plans/:id` | `getPlan` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:83` | بله | دارد | 0 |
| 327 | PATCH | `/symptoms/plans/:id` | `updatePlan` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:98` | بله | دارد | 0 |
| 328 | PATCH | `/symptoms/plans/:id/deactivate` | `deactivatePlan` | `SymptomController` | `src/modules/symptom/controllers/symptom.controller.ts:114` | بله | دارد | 0 |
| 329 | GET | `/symptoms/analytics/trend` | `getTrend` | `SymptomAnalyticsController` | `src/modules/symptom/controllers/symptomAnalytics.controller.ts:34` | بله | دارد | 0 |
| 330 | POST | `/symptom-logs` | `createLog` | `SymptomLogController` | `src/modules/symptom/controllers/symptomLog.controller.ts:38` | بله | دارد | 1 |
| 331 | GET | `/symptom-logs/recent` | `getRecent` | `SymptomLogController` | `src/modules/symptom/controllers/symptomLog.controller.ts:55` | بله | دارد | 0 |
| 332 | GET | `/symptom-logs/:id` | `getById` | `SymptomLogController` | `src/modules/symptom/controllers/symptomLog.controller.ts:74` | بله | دارد | 0 |
| 333 | GET | `/admin/doctors` | `list` | `AdminDoctorsController` | `src/modules/userProfile/controllers/admin-doctors.controller.ts:28` | بله | دارد | 0 |
| 334 | GET | `/caregiver/profile/me` | `getCaregiverMe` | `CaregiverProfileController` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:33` | بله | دارد | 1 |
| 335 | PATCH | `/caregiver/profile/me` | `updateCaregiverMe` | `CaregiverProfileController` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:39` | بله | دارد | 1 |
| 336 | POST | `/caregiver/profile/invite/accept` | `acceptInvite` | `CaregiverProfileController` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:48` | بله | دارد | 0 |
| 337 | GET | `/caregiver/profile/notifications` | `getMyNotificationPreferences` | `CaregiverProfileController` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:56` | بله | دارد | 0 |
| 338 | PATCH | `/caregiver/profile/notifications` | `updateMyNotificationPreferences` | `CaregiverProfileController` | `src/modules/userProfile/controllers/caregiverProfile.controller.ts:61` | بله | دارد | 0 |
| 339 | GET | `/doctor/profile/me` | `getDoctorMe` | `DoctorProfileController` | `src/modules/userProfile/controllers/doctorProfile.controller.ts:35` | بله | دارد | 0 |
| 340 | PATCH | `/doctor/profile/me` | `updateDoctorMe` | `DoctorProfileController` | `src/modules/userProfile/controllers/doctorProfile.controller.ts:41` | بله | دارد | 0 |
| 341 | GET | `/doctor/profile/:user_id` | `getDoctorForAdmin` | `DoctorProfileController` | `src/modules/userProfile/controllers/doctorProfile.controller.ts:48` | بله | دارد | 0 |
| 342 | PATCH | `/doctor/profile/:user_id` | `updateDoctorForAdmin` | `DoctorProfileController` | `src/modules/userProfile/controllers/doctorProfile.controller.ts:57` | بله | دارد | 0 |
| 343 | POST | `/patient/profile/me` | `createPatientMe` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:41` | بله | دارد | 1 |
| 344 | GET | `/patient/profile/me` | `getPatientMe` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:50` | بله | دارد | 1 |
| 345 | GET | `/patient/profile/me/with-completion` | `getPatientMeWithCompletion` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:57` | بله | دارد | 1 |
| 346 | PATCH | `/patient/profile/me` | `updatePatientMe` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:62` | بله | دارد | 1 |
| 347 | GET | `/patient/profile/caregivers` | `listCaregivers` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:71` | بله | دارد | 0 |
| 348 | POST | `/patient/profile/caregivers` | `addCaregiver` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:84` | بله | دارد | 0 |
| 349 | PATCH | `/patient/profile/caregivers/:caregiverId` | `updateCaregiverPermissions` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:96` | بله | دارد | 0 |
| 350 | DELETE | `/patient/profile/caregivers/:caregiverId` | `deleteCaregiver` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:109` | بله | دارد | 0 |
| 351 | POST | `/patient/profile/invite` | `inviteCaregiver` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:120` | بله | دارد | 0 |
| 352 | GET | `/patient/profile/notifications` | `getMyNotificationPreferences` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:132` | بله | دارد | 0 |
| 353 | PATCH | `/patient/profile/notifications` | `updateMyNotificationPreferences` | `PatientProfileController` | `src/modules/userProfile/controllers/patientProfile.controller.ts:137` | بله | دارد | 0 |
| 354 | GET | `/pharmacist/profile/me` | `getPharmacistMe` | `PharmacistProfileController` | `src/modules/userProfile/controllers/pharmacistProfile.controller.ts:25` | بله | دارد | 0 |
| 355 | PATCH | `/pharmacist/profile/me` | `updatePharmacistMe` | `PharmacistProfileController` | `src/modules/userProfile/controllers/pharmacistProfile.controller.ts:31` | بله | دارد | 0 |
| 356 | GET | `/pharmacist/profile/notifications` | `getMyNotificationPreferences` | `PharmacistProfileController` | `src/modules/userProfile/controllers/pharmacistProfile.controller.ts:40` | بله | دارد | 0 |
| 357 | PATCH | `/pharmacist/profile/notifications` | `updateMyNotificationPreferences` | `PharmacistProfileController` | `src/modules/userProfile/controllers/pharmacistProfile.controller.ts:45` | بله | دارد | 0 |

## حدود این سند

- استخراج‌گر، فراخوانی‌های Axios/API Client و Decoratorهای Nest را به‌صورت ایستا می‌خواند؛ URLهایی که کاملاً در Runtime ساخته شوند یا از Config اولیهٔ Axios بازارسال شوند، Endpoint لفظی تازه محسوب نمی‌شوند.
- تطابق مسیر، وجود یا مالکیت Resource، اعتبار DTO بدنه، وضعیت احراز هویت و رفتار دیتابیس/Staging را ثابت نمی‌کند.
- برای تغییرات این مأموریت، معنای `PATIENT_PROFILE_REQUIRED`، گیت‌کردن Readها، مالکیت صف آفلاین، Retry و Header/Navigation در گزارش `docs/audit/API_404_MISMATCH_EVIDENCE_REPORT_FA.md` و تست‌های نام‌برده در همان گزارش بررسی شده است.

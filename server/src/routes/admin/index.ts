import { Router } from 'express'
import { aiHealth } from '../../ai/claude.ts'
import { z } from 'zod'
import { accountFingerprint, currentAdmin, isOwnerPassword, OWNER, ownerFingerprint, requireAdmin } from '../../auth/admin.ts'
import { DUMMY_HASH, verifyPassword } from '../../auth/password.ts'
import { endSession, startSession } from '../../auth/session.ts'
import { dbState } from '../../db.ts'
import { loginRateLimit, parseBody } from '../../http.ts'
import { Admin } from '../../models/Admin.ts'
import { Customer } from '../../models/Customer.ts'
import { Plan } from '../../models/Plan.ts'
import { storageStatus } from '../../storage.ts'
import { actionLogRouter } from './actionLog.ts'
import { adiRouter } from './adi.ts'
import { adminsRouter } from './admins.ts'
import { assetsRouter } from './assets.ts'
import { broadcastsRouter } from './broadcasts.ts'
import { adminBusinessRouter } from './business.ts'
import { adminContentPerformanceRouter } from './contentPerformance.ts'
import { adminChatRouter } from './chat.ts'
import { customersRouter } from './customers.ts'
import { controlRouter } from './control.ts'
import { customerStatusRouter } from './customerStatus.ts'
import { dictationRouter } from './dictation.ts'
import { adminDocsRouter } from './docs.ts'
import { adminNotebookRouter } from './notebook.ts'
import { historyRouter } from './history.ts'
import { adminHelpRouter } from './help.ts'
import { adminComplaintsRouter } from '../complaints.ts'
import { blockersRouter } from './blockers.ts'
import { followRouter } from './follow.ts'
import { workPlanRouter } from './workPlan.ts'
import { adminGameRouter } from './game.ts'
import { worksheetSetupRouter } from './worksheetSetup.ts'
import { adminLeagueRouter } from './league.ts'
import { brainRouter } from './brain.ts'
import { calendarRouter } from './calendar.ts'
import { googleCalendarRouter } from './googleCalendar.ts'
import { calendarInvitesRouter, customerCalendarFollows } from './calendarInvites.ts'
import { coachUpdatesRouter } from './coachUpdates.ts'
import { labRouter } from './lab.ts'
import { lessonCenterRouter } from './lessonCenter.ts'
import { lessonKnowledgeRouter } from './lessonKnowledge.ts'
import { lessonsRouter } from './lessons.ts'
import { meetingDraftRouter } from './meetingDraft.ts'
import { meetingPrepRouter } from './meetingPrep.ts'
import { methodsRouter } from './methods.ts'
import { modelingUsageRouter } from './modelingUsage.ts'
import { adminResearchRouter } from './research.ts'
import { plansRouter } from './plans.ts'
import { privacyRouter } from './privacy.ts'
import { qualityRouter } from './quality.ts'
import { adminRewardsRouter } from './rewards.ts'
import { reviewStyleRouter } from './reviewStyle.ts'
import { serviceRouter } from './service.ts'
import { reviewCenterRouter } from './reviewCenter.ts'
import { reviewRulesRouter } from './reviewRules.ts'
import { submissionsRouter } from './submissions.ts'
import { teamTasksRouter } from './teamTasks.ts'
import { viewAsRouter } from './viewAs.ts'
import { voicesRouter } from './voices.ts'
import { whatsappRouter } from './whatsapp.ts'
import { worksRouter } from './works.ts'

export const adminRouter = Router()

// ---------- Admin session ----------
// With an email: an admin account. Without an email: the main password (ADMIN_PASSWORD in .env).

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).default(''),
  password: z.string().min(1, 'הזינו סיסמה').max(200),
})

adminRouter.post('/login', loginRateLimit(), async (req, res) => {
  const body = parseBody(loginSchema, req, res)
  if (!body) return

  if (!body.email) {
    if (!isOwnerPassword(body.password)) {
      res.status(401).json({ error: 'סיסמה שגויה' })
      return
    }
    await startSession(res, 'admin', OWNER, ownerFingerprint)
    res.json({ ok: true })
    return
  }

  const admin = await Admin.findOne({ email: body.email }).select('+passwordHash')
  // Check a dummy hash when the email is unknown, so both cases take the same time.
  const ok = await verifyPassword(body.password, admin?.passwordHash ?? DUMMY_HASH)
  if (!admin || !ok) {
    res.status(401).json({ error: 'האימייל או הסיסמה שגויים' })
    return
  }
  admin.lastLoginAt = new Date()
  await admin.save()
  await startSession(res, 'admin', admin.id as string, accountFingerprint(admin.passwordHash))
  res.json({ ok: true })
})

adminRouter.post('/logout', (_req, res) => {
  endSession(res, 'admin')
  res.json({ ok: true })
})

adminRouter.get('/me', async (req, res) => {
  const admin = await currentAdmin(req)
  res.status(admin ? 200 : 401).json({ admin })
})

// ---------- Everything below needs an admin session ----------

adminRouter.use(requireAdmin)
adminRouter.use(customerCalendarFollows)

adminRouter.get('/status', async (_req, res) => {
  const [storage, customers, plans] = await Promise.all([
    storageStatus(),
    Customer.estimatedDocumentCount(),
    Plan.estimatedDocumentCount(),
  ])
  res.json({ db: dbState(), storage, customers, plans, ai: aiHealth() })
})

adminRouter.use(actionLogRouter)
adminRouter.use(viewAsRouter)
adminRouter.use(teamTasksRouter)
adminRouter.use('/customers', customersRouter)
adminRouter.use(customerStatusRouter)
adminRouter.use(coachUpdatesRouter)
adminRouter.use(meetingPrepRouter)
adminRouter.use(calendarRouter)
adminRouter.use(googleCalendarRouter)
adminRouter.use(calendarInvitesRouter)
adminRouter.use(controlRouter)
adminRouter.use(serviceRouter)
adminRouter.use('/plans', plansRouter)
adminRouter.use('/admins', adminsRouter)
adminRouter.use(assetsRouter)
adminRouter.use(submissionsRouter)
adminRouter.use(adminGameRouter)
adminRouter.use(worksheetSetupRouter)
adminRouter.use(worksRouter)
adminRouter.use(reviewCenterRouter)
adminRouter.use(reviewRulesRouter)
adminRouter.use(followRouter)
adminRouter.use(workPlanRouter)
adminRouter.use(blockersRouter)
adminRouter.use(adminDocsRouter)
adminRouter.use(adminNotebookRouter)
adminRouter.use(historyRouter)
adminRouter.use(reviewStyleRouter)
adminRouter.use(brainRouter)
adminRouter.use(labRouter)
adminRouter.use(methodsRouter)
adminRouter.use(lessonsRouter)
adminRouter.use(lessonCenterRouter)
adminRouter.use(lessonKnowledgeRouter)
adminRouter.use(whatsappRouter)
adminRouter.use(voicesRouter)
adminRouter.use(dictationRouter)
adminRouter.use(meetingDraftRouter)
adminRouter.use(adiRouter)
adminRouter.use(broadcastsRouter)
adminRouter.use(adminChatRouter)
adminRouter.use(adminLeagueRouter)
adminRouter.use(adminBusinessRouter)
adminRouter.use(adminContentPerformanceRouter)
adminRouter.use(qualityRouter)
adminRouter.use(modelingUsageRouter)
adminRouter.use(adminResearchRouter)
adminRouter.use(adminRewardsRouter)
adminRouter.use(privacyRouter)
adminRouter.use(adminHelpRouter)
adminRouter.use(adminComplaintsRouter)

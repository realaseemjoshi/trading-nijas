export type UserRole =
  | 'member'
  | 'support_staff'
  | 'community_moderator'
  | 'course_manager'
  | 'admin'
  | 'super_admin'
  | 'moderator';

export type AccountStatus = 'active' | 'suspended';
export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit';
export type Timeframe = '1M' | '5M' | '15M' | '30M' | '1H' | '4H' | '1D' | '1W';

export type MarketFeedStatus =
  | 'LIVE'
  | 'DELAYED'
  | 'MARKET CLOSED'
  | 'STALE DATA'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'DATA UNAVAILABLE';

export interface CandlePoint {
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Instrument {
  symbol: string;
  name: string;
  assetClass: 'Crypto' | 'Equities' | 'Indices' | 'FX';
  price: number | null;
  prevClose: number | null;
  changePct: number | null;
  high24h: number | null;
  low24h: number | null;
  volume: string | null;
  tickSize: number;
  feedStatus: MarketFeedStatus;
  providerName: string;
  feedTier: string;
  dataTimestamp: string | null;
  sessionNote: string;
  candles: CandlePoint[];
}

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  mfaEnabled?: boolean;
  mfaSecret?: string;
  mutedUntil?: string;
  muteReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  userId: string;
  tokenHash: string;
  csrfTokenHash: string;
  userAgent: string;
  rememberMe: boolean;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
  rotatedFromId?: string;
}

export interface VerificationToken {
  id: string;
  userId: string;
  type: 'email_verify' | 'password_reset';
  tokenHash: string;
  expiresAt: string;
  usedAt?: string;
}

export interface UserProfile {
  userId: string;
  displayName: string;
  handle: string;
  bio: string;
  avatarUrl?: string;
  experienceLevel: 'Foundational' | 'Intermediate' | 'Advanced';
  level: number;
  xp: number;
  xpToNext: number;
  learningStreakDays: number;
  lastActivityDate: string;
  loginDays?: string[];
  streakFreezeAvailable?: number;
  privacyPublicLeaderboard: boolean;
}

export interface DeskSavedLayout {
  id: string;
  name: string;
  updatedAt: string;
  config: Omit<DeskWorkspacePreferences, 'savedLayouts' | 'activeLayoutId'>;
}

export interface DeskWorkspacePreferences {
  executionMode: 'compact' | 'expanded';
  executionOpen?: boolean;
  executionCollapsed: boolean;
  executionPosition?: { x: number; y: number };
  sidePanelOpen: boolean;
  sidePanelTab: 'watchlist' | 'depth' | 'alerts' | 'info';
  bottomPanelCollapsed: boolean;
  bottomPanelHeight: number;
  chartType: 'candles' | 'hollow' | 'bars' | 'line' | 'area';
  indicators: {
    sma20: boolean;
    ema20: boolean;
    bb: boolean;
    vwap: boolean;
    volume: boolean;
    subPane: 'none' | 'rsi' | 'macd';
  };
  chartSettings: {
    showGrid: boolean;
    autoScale: boolean;
    logScale: boolean;
    showPositionLines: boolean;
    showOrderLines: boolean;
  };
  visibleToolbarTools: {
    compare: boolean;
    indicators: boolean;
    drawings: boolean;
    alerts: boolean;
    undoRedo: boolean;
  };
  activeLayoutId?: string;
  savedLayouts?: DeskSavedLayout[];
}

export interface UserSettings {
  userId: string;
  defaultRiskPct: number;
  defaultOrderType: OrderType;
  confirmBeforeOrder: boolean;
  ambientParticles: boolean;
  cursorParticles: boolean;
  particleDensity: 'low' | 'medium' | 'high';
  deskWorkspace?: DeskWorkspacePreferences;
}

export interface PaperAccount {
  id: string;
  userId: string;
  initialBalance: number;
  cashBalance: number;
  realizedPnl: number;
  totalFeesPaid: number;
  resetCount: number;
  disqualifiedFromLeaderboard?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountTransaction {
  id: string;
  accountId: string;
  userId: string;
  type:
    | 'initial_deposit'
    | 'trade_debit'
    | 'trade_credit'
    | 'realized_pnl'
    | 'fee'
    | 'account_reset';
  amount: number;
  balanceAfter: number;
  referenceId?: string;
  note: string;
  createdAt: string;
}

export interface Order {
  id: string;
  accountId: string;
  userId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  qty: number;
  limitPrice?: number;
  stopPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  riskPct?: number;
  status: 'filled' | 'pending' | 'cancelled' | 'rejected';
  filledPrice?: number;
  feePaid: number;
  createdAt: string;
  updatedAt: string;
}

export interface Position {
  id: string;
  accountId: string;
  userId: string;
  symbol: string;
  side: OrderSide;
  qty: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  riskPct?: number;
  openedAt: string;
  closedAt?: string;
  exitPrice?: number;
  realizedPnl?: number;
  rMultiple?: number;
  status: 'open' | 'closed';
}

export interface Trade {
  id: string;
  accountId: string;
  userId: string;
  orderId: string;
  positionId: string;
  symbol: string;
  side: OrderSide;
  qty: number;
  price: number;
  fee: number;
  realizedPnl?: number;
  executedAt: string;
}

export interface WatchlistItem {
  symbol: string;
  sortOrder: number;
  addedAt: string;
}

export interface Watchlist {
  id: string;
  userId: string;
  name: string;
  items: WatchlistItem[];
  createdAt: string;
}

export interface PriceAlert {
  id: string;
  userId: string;
  symbol: string;
  condition: 'above' | 'below';
  targetPrice: number;
  triggered: boolean;
  triggeredAt?: string;
  createdAt: string;
}

export interface ChartDrawing {
  id: string;
  userId: string;
  symbol: string;
  kind: 'horizontal' | 'trendline' | 'fibonacci' | 'rectangle';
  p1: { index: number; price: number; timestamp?: number };
  p2?: { index: number; price: number; timestamp?: number };
  color?: string;
  label?: string;
  createdAt: string;
}

export interface Strategy {
  id: string;
  userId: string;
  name: string;
  description: string;
  instruments: string[];
  timeframe: Timeframe;
  indicators: string[];
  entryRules: string;
  exitRules: string;
  stopLossPct: number;
  takeProfitPct: number;
  riskPerTradePct: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BacktestTrade {
  entryTime: string;
  exitTime: string;
  side: OrderSide;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  rMultiple: number;
  fee: number;
  exitReason: 'stop_loss' | 'take_profit' | 'signal_exit';
}

export interface BacktestResult {
  id: string;
  userId: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  timeframe: Timeframe;
  dataSourceLabel: string;
  initialCapital: number;
  finalCapital: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  netReturnPct: number;
  averageR: number;
  expectancy: number;
  equityCurve: { step: string; equity: number }[];
  trades: BacktestTrade[];
  createdAt: string;
}

export type JournalEmotion =
  | 'Calm'
  | 'Focused'
  | 'Disciplined'
  | 'Hesitant'
  | 'FOMO'
  | 'Overconfident'
  | 'Frustrated';

export type TradingSessionName = 'New York' | 'London' | 'Asia' | '24/7 Crypto';

export interface JournalAttachment {
  id: string;
  label: string;
  url: string;
}

export interface JournalEntry {
  id: string;
  userId: string;
  tradeId?: string;
  positionId?: string;
  symbol: string;
  direction?: OrderSide;
  entryDate?: string;
  exitDate?: string;
  session?: TradingSessionName;
  setup: string;
  marketConditions?: string;
  reasoning: string;
  entryReasoning?: string;
  stopLossReasoning?: string;
  exitReasoning?: string;
  emotion: JournalEmotion;
  executionQuality?: number; // 1-5
  followedPlan?: boolean;
  mistakes: string;
  lessonsLearned: string;
  screenshotUrl?: string;
  attachments?: JournalAttachment[];
  outcomeR?: number;
  realizedPnl?: number;
  createdAt: string;
  updatedAt: string;
}

// --- Academy (6 Gamified Stages, Separate from Commercial Video Courses) ---
export interface Course {
  id: string;
  stageNumber?: number;
  stageCode?: string;
  title: string;
  description: string;
  difficulty?: 'Foundational' | 'Intermediate' | 'Advanced';
  sortOrder: number;
  unlockRequirement?: string;
}

export interface LessonQuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface Lesson {
  id: string;
  courseId: string;
  slug: string;
  title: string;
  topic: string;
  durationMinutes: number;
  xpReward: number;
  timedSeconds?: number;
  sortOrder: number;
  summary: string;
  sections: { heading: string; body: string }[];
  quiz: LessonQuizQuestion[];
}

export interface LessonProgress {
  userId: string;
  lessonId: string;
  completed: boolean;
  bookmarked: boolean;
  notes: string;
  quizScore?: number;
  timedChallengeBestSec?: number;
  timedChallengePassed?: boolean;
  completedAt?: string;
}

export interface TimedChallengeSession {
  id: string;
  userId: string;
  lessonId: string;
  startedAt: string;
  expiresAt: string;
  durationSeconds: number;
  completedAt?: string;
  passed?: boolean;
  score?: number;
}

export interface XpRulesConfig {
  lessonCompletionXp: number;
  timedChallengeXp: number;
  chartDrillXp: number;
  dailyChallengeXp: number;
  weeklyChallengeXp: number;
  journalReflectionXp: number;
  strategyCreationXp: number;
  backtestXp: number;
  loginStreakBonusXp: number;
}

export interface AcademyChallenge {
  id: string;
  cadence: 'daily' | 'weekly';
  title: string;
  description: string;
  metricKey:
    | 'lessons_completed'
    | 'drills_passed'
    | 'journal_entries'
    | 'sl_protected_orders'
    | 'timed_challenges';
  target: number;
  xpReward: number;
}

export interface UserChallengeClaim {
  userId: string;
  challengeId: string;
  periodKey: string;
  claimedAt: string;
}

export interface Drill {
  id: string;
  title: string;
  category: string;
  difficulty: 'Foundational' | 'Intermediate' | 'Advanced';
  instructions: string;
  hint: string;
  xpReward: number;
  kind: 'price_level' | 'position_size' | 'multiple_choice';
  symbol: string;
  candles: CandlePoint[];
  targetPrice?: number;
  tolerancePct?: number;
  accountSize?: number;
  riskPct?: number;
  stopDistance?: number;
  expectedShares?: number;
  options?: string[];
  correctOptionIndex?: number;
}

export type ChartDrill = Drill;

export interface DrillAttempt {
  id: string;
  userId: string;
  drillId: string;
  passed: boolean;
  score: number;
  submittedAnswer: string;
  feedback: string;
  createdAt: string;
}

export interface Mission {
  id: string;
  title: string;
  description: string;
  category: 'Risk' | 'Education' | 'Discipline' | 'Analysis';
  metricKey:
    | 'lessons_completed'
    | 'drills_passed'
    | 'journal_entries'
    | 'backtests_run'
    | 'sl_protected_orders'
    | 'closed_trades'
    | 'timed_challenges';
  target: number;
  xpReward: number;
}

export interface UserMissionProgress {
  userId: string;
  missionId: string;
  progress: number;
  claimed: boolean;
  claimedAt?: string;
}

export type AchievementRarity =
  | 'Common'
  | 'Uncommon'
  | 'Rare'
  | 'Epic'
  | 'Legendary';

export interface Achievement {
  id: string;
  title: string;
  description: string;
  category: 'Account' | 'Trading' | 'Learning' | 'Journal' | 'Strategy' | 'Community';
  tier: string;
  rarity: AchievementRarity;
  xpReward: number;
  metricKey: string;
  target: number;
}

export interface UserAchievement {
  userId: string;
  achievementId: string;
  progress?: number;
  unlockedAt: string;
}

export interface XPTransaction {
  id: string;
  userId: string;
  amount: number;
  source: string;
  note: string;
  createdAt: string;
}

// --- Commercial Video Courses (Strictly Separate from Academy Stages, Starts Empty) ---
export type VideoCourseStatus = 'draft' | 'published' | 'archived';

export interface CourseVideoAsset {
  id: string;
  courseId: string;
  kind: 'thumbnail' | 'video';
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  uploadedBy: string;
  createdAt: string;
}

export interface CourseLesson {
  id: string;
  courseId: string;
  moduleId: string;
  title: string;
  description: string;
  durationMinutes: number;
  sortOrder: number;
  isFreePreview: boolean;
  videoAssetId?: string;
}

export interface CourseModule {
  id: string;
  courseId: string;
  title: string;
  description: string;
  sortOrder: number;
}

export interface VideoCourse {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  instructorName: string;
  level: 'Foundational' | 'Intermediate' | 'Advanced';
  currency: 'INR' | 'USD';
  priceMinor: number;
  discountPriceMinor?: number;
  thumbnailAssetId?: string;
  status: VideoCourseStatus;
  publishedAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CourseEnrollment {
  id: string;
  courseId: string;
  userId: string;
  source: 'payment' | 'admin_grant' | 'free';
  completedLessonIds: string[];
  status: 'active' | 'revoked';
  enrolledAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  gateway: 'razorpay' | 'stripe' | 'manual_admin';
  gatewayPaymentId?: string;
  webhookEventId?: string;
  courseId: string;
  userId: string;
  currency: 'INR' | 'USD';
  grossAmountMinor: number;
  feeMinor: number;
  netAmountMinor: number;
  status: 'pending' | 'captured' | 'failed' | 'refunded';
  createdAt: string;
  capturedAt?: string;
}

export interface CoursePurchase {
  id: string;
  courseId: string;
  userId: string;
  paymentId: string;
  currency: 'INR' | 'USD';
  amountMinor: number;
  status: 'completed' | 'refunded';
  purchasedAt: string;
}

export interface RefundRecord {
  id: string;
  paymentId: string;
  purchaseId: string;
  courseId: string;
  userId: string;
  currency: 'INR' | 'USD';
  amountMinor: number;
  reason: string;
  processedBy: string;
  createdAt: string;
}

export interface CourseWaitlistSignup {
  id: string;
  userId?: string;
  email: string;
  consent: boolean;
  createdAt: string;
}

// --- Community & Global Live Chat ---
export interface CommunityChannel {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface CommunityPost {
  id: string;
  channelId: string;
  userId: string;
  authorHandle: string;
  authorLevel: number;
  title: string;
  body: string;
  setupTag: string;
  likesUserIds: string[];
  reactions?: Record<string, string[]>;
  pinned: boolean;
  hidden: boolean;
  createdAt: string;
}

export interface CommunityComment {
  id: string;
  postId: string;
  parentCommentId?: string;
  userId: string;
  authorHandle: string;
  body: string;
  hidden: boolean;
  createdAt: string;
}

export interface GlobalChatMessage {
  id: string;
  userId: string;
  authorHandle: string;
  authorName: string;
  authorLevel: number;
  authorRole: UserRole;
  body: string;
  replyToId?: string;
  reactions: Record<string, string[]>;
  deleted: boolean;
  deletedBy?: string;
  createdAt: string;
}

export interface ChatModerationAction {
  id: string;
  targetUserId?: string;
  messageId?: string;
  moderatorId: string;
  action: 'delete_message' | 'mute_user' | 'unmute_user' | 'suspend_user';
  reason: string;
  expiresAt?: string;
  createdAt: string;
}

export interface UserBlock {
  blockerUserId: string;
  blockedUserId: string;
  createdAt: string;
}

export interface ContentReport {
  id: string;
  reporterUserId: string;
  targetType: 'post' | 'comment' | 'chat_message' | 'user';
  targetId: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  reviewedBy?: string;
  createdAt: string;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  userId?: string;
  action: string;
  resource: string;
  details: string;
  createdAt: string;
}

export interface LeaderboardSnapshot {
  id: string;
  capturedAt: string;
  topHandles: { handle: string; realizedPnl: number; returnPct: number }[];
}

export interface DatabaseState {
  schemaVersion?: number;
  users: User[];
  sessions: Session[];
  verificationTokens: VerificationToken[];
  profiles: UserProfile[];
  settings: UserSettings[];
  accounts: PaperAccount[];
  accountTransactions: AccountTransaction[];
  instruments: Instrument[];
  orders: Order[];
  positions: Position[];
  trades: Trade[];
  watchlists: Watchlist[];
  priceAlerts: PriceAlert[];
  drawings: ChartDrawing[];
  strategies: Strategy[];
  backtests: BacktestResult[];
  journalEntries: JournalEntry[];
  // Academy (6 Stages)
  courses: Course[];
  lessons: Lesson[];
  lessonProgress: LessonProgress[];
  timedChallenges: TimedChallengeSession[];
  xpRules: XpRulesConfig;
  academyChallenges: AcademyChallenge[];
  challengeClaims: UserChallengeClaim[];
  drills: Drill[];
  drillAttempts: DrillAttempt[];
  missions: Mission[];
  userMissions: UserMissionProgress[];
  achievements: Achievement[];
  userAchievements: UserAchievement[];
  xpTransactions: XPTransaction[];
  // Commercial Video Courses (Starts strictly empty)
  videoCourses: VideoCourse[];
  courseModules: CourseModule[];
  courseLessons: CourseLesson[];
  courseVideoAssets: CourseVideoAsset[];
  courseEnrollments: CourseEnrollment[];
  payments: PaymentRecord[];
  coursePurchases: CoursePurchase[];
  refunds: RefundRecord[];
  courseWaitlist: CourseWaitlistSignup[];
  // Community & Global Chat
  channels: CommunityChannel[];
  posts: CommunityPost[];
  comments: CommunityComment[];
  globalChatMessages: GlobalChatMessage[];
  chatModerationActions: ChatModerationAction[];
  userBlocks: UserBlock[];
  reports: ContentReport[];
  notifications: Notification[];
  auditLogs: AuditLog[];
  leaderboardSnapshots: LeaderboardSnapshot[];
}

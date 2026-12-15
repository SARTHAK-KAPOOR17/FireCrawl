import mongoose from 'mongoose';

const jobSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    urls: {
      type: [String],
      required: true,
      validate: {
        validator: (v) => Array.isArray(v) && v.length > 0,
        message: 'Job must contain at least one URL',
      },
    },
    selectors: {
      type: Map,
      of: String,
      default: () => new Map(),
    },
    // Optional CSS selector for a repeating container (e.g. a product card).
    // When set, each match becomes its own result and field selectors are
    // evaluated relative to that container.
    // Optional per-field conversion: text (default), number, url (made absolute) or date (ISO)
    fieldTypes: {
      type: Map,
      of: { type: String, enum: ['text', 'number', 'url', 'date'] },
      default: () => new Map(),
    },
    // Following links from the start URLs (see shared/src/crawl.js for page roles)
    crawl: {
      enabled: { type: Boolean, default: false },
      nextPageSelector: { type: String, trim: true, default: null },
      linkSelector: { type: String, trim: true, default: null },
      sitemap: { type: Boolean, default: false },
      maxPages: { type: Number, default: 100, min: 1, max: 1000 },
    },
    // Dynamic mode: wait until this element exists before reading the page
    // fields: selector values only; markdown: page content only; both
    outputFormat: {
      type: String,
      enum: ['fields', 'markdown', 'both'],
      default: 'fields',
    },
    // Called when a run ends; deliveries are signed with webhookSecret (never listed)
    webhookUrl: {
      type: String,
      trim: true,
      default: null,
    },
    webhookSecret: {
      type: String,
      default: null,
      select: false,
    },
    // Fetch through the worker's proxy pool (PROXY_URLS); fails rather than going direct
    useProxy: {
      type: Boolean,
      default: false,
    },
    waitForSelector: {
      type: String,
      trim: true,
      default: null,
    },
    itemSelector: {
      type: String,
      trim: true,
      default: null,
    },
    mode: {
      type: String,
      enum: ['static', 'dynamic'],
      default: 'static',
    },
    status: {
      type: String,
      enum: ['idle', 'queued', 'running', 'completed', 'failed', 'cancelled'],
      default: 'idle',
    },
    // 5-part cron expression (e.g. "0 9 * * 1"), evaluated in scheduleTimezone
    schedule: {
      type: String,
      default: null,
    },
    scheduleTimezone: {
      type: String,
      default: 'UTC',
    },
    aiFallback: {
      type: Boolean,
      default: false,
    },
    suggestedSelectors: {
      type: Map,
      of: new mongoose.Schema(
        {
          selector: { type: String, required: true },
          verifiedAt: { type: Date, default: Date.now },
          sampleUrl: { type: String, default: null },
        },
        { _id: false }
      ),
      default: () => new Map(),
    },
  },
  {
    timestamps: true,
  }
);

jobSchema.index({ userId: 1 });
// Jobs list: newest first for one user
jobSchema.index({ userId: 1, createdAt: -1 });

// The webhook signing secret is only ever returned by its own endpoint
jobSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.webhookSecret;
    return ret;
  },
});

export const Job = mongoose.models.Job || mongoose.model('Job', jobSchema);

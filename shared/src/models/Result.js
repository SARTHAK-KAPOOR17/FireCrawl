import mongoose from 'mongoose';

const resultSchema = new mongoose.Schema(
  {
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Job',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    url: {
      type: String,
      required: true,
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // Position of the item on its page when the job uses an itemSelector; null otherwise
    // Page content as Markdown, for jobs with outputFormat "markdown" or "both"
    markdown: {
      type: String,
      default: undefined,
    },
    markdownChars: {
      type: Number,
      default: undefined,
    },
    // The run that stored this version (results are only stored when new or changed)
    runId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'JobRun',
      default: null,
    },
    itemIndex: {
      type: Number,
      default: null,
    },
    contentHash: {
      type: String,
      required: true,
    },
    scrapedAt: {
      type: Date,
      default: Date.now,
    },
    meta: {
      extractedBy: {
        type: Map,
        of: {
          type: String,
          enum: ['selector', 'suggested', 'ai'],
        },
        default: () => new Map(),
      },
      // Page title and whether the Markdown was cut at the size limit (Markdown jobs)
      title: { type: String, default: undefined },
      markdownTruncated: { type: Boolean, default: undefined },
    },
  },
  {
    timestamps: false,
  }
);

resultSchema.index({ jobId: 1, url: 1, contentHash: 1 }, { unique: true });
resultSchema.index({ jobId: 1, scrapedAt: -1 });

/**
 * Safely drops legacy (jobId, contentHash) unique index if it exists in the database
 * @param {mongoose.Model} [ResultModel]
 */
export async function dropLegacyResultIndex(ResultModel = Result) {
  try {
    if (!ResultModel?.collection) return;
    const indexes = await ResultModel.collection.indexes();
    const legacyIndex = indexes.find(
      (idx) =>
        idx.name === 'jobId_1_contentHash_1' ||
        (idx.key?.jobId === 1 && idx.key?.contentHash === 1 && !idx.key?.url)
    );
    if (legacyIndex) {
      await ResultModel.collection.dropIndex(legacyIndex.name);
    }
  } catch (_) {
    // Ignore error if index doesn't exist or collection hasn't been created yet
  }
}

export const Result = mongoose.models.Result || mongoose.model('Result', resultSchema);

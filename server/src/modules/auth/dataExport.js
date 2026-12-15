import { Job, JobRun, Result, ApiKey } from '@scraper/shared';
import { User } from '../../models/User.js';

/**
 * Streams everything stored about a user as one JSON document (data
 * portability): profile, jobs, run history, results and API key metadata.
 * Secrets (password hash, key hashes, webhook secrets, pending tokens) are left out.
 */
export async function streamAccountExport({ userId, res }, models = { User, Job, JobRun, Result, ApiKey }) {
  const user = await models.User.findById(userId);
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="firecrawl-account-export-${stamp}.json"`);

  res.write('{\n"exportedAt": ' + JSON.stringify(new Date().toISOString()));
  res.write(',\n"profile": ' + JSON.stringify(user ? user.toJSON() : null));

  const writeArray = async (name, cursor) => {
    res.write(`,\n"${name}": [`);
    let first = true;
    for await (const doc of cursor) {
      res.write((first ? '\n' : ',\n') + JSON.stringify(doc));
      first = false;
    }
    res.write('\n]');
  };

  await writeArray('jobs', models.Job.find({ userId }).lean().cursor());
  await writeArray('runs', models.JobRun.find({ userId }).sort({ startedAt: -1 }).lean().cursor());
  await writeArray('results', models.Result.find({ userId }).sort({ scrapedAt: -1 }).lean().cursor());
  await writeArray('apiKeys', models.ApiKey.find({ userId }).select('name prefix createdAt lastUsedAt revokedAt').lean().cursor());
  res.write('\n}\n');
  res.end();
}

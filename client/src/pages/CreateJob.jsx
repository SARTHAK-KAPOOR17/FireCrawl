import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import api from '../api/axios';
import { useToast } from '../context/ToastContext';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Plus, Trash2, ArrowLeft, Info, HelpCircle, Sparkles } from 'lucide-react';
import { SelectorPreview } from '../components/SelectorPreview';
import { ScheduleField } from '../components/ScheduleField';
import { CrawlField, crawlError } from '../components/CrawlField';

// Fields of a job that are edited through the advanced options section
// Field types are edited per selector row (see collectRules), not here
const ADVANCED_KEYS = ['schedule', 'scheduleTimezone', 'crawl', 'waitForSelector', 'outputFormat', 'webhookUrl', 'useProxy'];
function pickAdvanced(job) {
  const out = {};
  for (const k of ADVANCED_KEYS) if (job[k] !== undefined && job[k] !== null) out[k] = job[k];
  return out;
}

export default function CreateJob() {
  const navigate = useNavigate();
  const toast = useToast();
  // /jobs/:id/edit reuses this form for editing
  const { id: editId } = useParams();
  const isEdit = Boolean(editId);
  const [loadingJob, setLoadingJob] = useState(isEdit);

  const [name, setName] = useState('');
  const [rawUrls, setRawUrls] = useState('');
  const [selectors, setSelectors] = useState([
    { key: 'title', value: 'h1' },
    { key: 'price', value: '.price' },
  ]);
  const [itemSelector, setItemSelector] = useState('');
  const [mode, setMode] = useState('static');
  const [aiFallback, setAiFallback] = useState(false);
  const [runNow, setRunNow] = useState(true);
  const [loading, setLoading] = useState(false);
  const [formErrors, setFormErrors] = useState({});

  // Advanced options (crawl, schedule, output, webhook) live in this object so the
  // create and edit flows share one place for loading and saving them.
  const [advanced, setAdvanced] = useState({});
  const extraPayload = () => advanced;
  const applyJobToExtraState = (j) => setAdvanced(pickAdvanced(j));

  // Current extraction rules from the form (blank rows ignored); shared by submit and preview
  const collectRules = () => {
    const selectorsObj = {};
    const fieldTypes = {};
    for (const { key, value, type } of selectors) {
      if (!key.trim() || !value.trim()) continue;
      selectorsObj[key.trim()] = value.trim();
      if (type && type !== 'text') fieldTypes[key.trim()] = type;
    }
    return {
      selectors: selectorsObj,
      fieldTypes,
      itemSelector: itemSelector.trim() || null,
      mode,
      waitForSelector: mode === 'dynamic' ? advanced.waitForSelector?.trim() || null : null,
      useProxy: Boolean(advanced.useProxy),
    };
  };

  useEffect(() => {
    if (!isEdit) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(`/jobs/${editId}`);
        if (cancelled) return;
        const j = data.job;
        setName(j.name || '');
        setRawUrls((j.urls || []).join('\n'));
        setSelectors(
          Object.entries(j.selectors || {}).map(([key, value]) => ({
            key,
            value,
            type: j.fieldTypes?.[key] || 'text',
          }))
        );
        setItemSelector(j.itemSelector || '');
        setMode(j.mode || 'static');
        setAiFallback(Boolean(j.aiFallback));
        setRunNow(false);
        applyJobToExtraState?.(j);
      } catch (err) {
        toast.error(err.friendlyMessage || 'Could not load this job');
        navigate('/jobs');
      } finally {
        if (!cancelled) setLoadingJob(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  // Parse and validate URLs on the client
  const { validUrls, invalidCount, totalCount } = useMemo(() => {
    const lines = rawUrls
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const valid = [];
    let invalid = 0;

    for (const line of lines) {
      try {
        const u = new URL(line);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          valid.push(line);
        } else {
          invalid++;
        }
      } catch {
        invalid++;
      }
    }

    return {
      validUrls: valid,
      invalidCount: invalid,
      totalCount: lines.length,
    };
  }, [rawUrls]);

  const handleAddSelector = () => {
    setSelectors([...selectors, { key: '', value: '' }]);
  };

  const handleRemoveSelector = (index) => {
    if (selectors.length <= 1) {
      toast.error('You must define at least one selector.');
      return;
    }
    setSelectors(selectors.filter((_, i) => i !== index));
  };

  const handleSelectorChange = (index, field, value) => {
    const updated = [...selectors];
    updated[index][field] = value;
    setSelectors(updated);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errors = {};

    if (!name.trim()) {
      errors.name = 'Job name is required';
    }

    if (validUrls.length === 0) {
      errors.urls = 'You must provide at least one valid http or https URL';
    } else if (validUrls.length > 500) {
      errors.urls = 'Maximum of 500 URLs allowed per job';
    }

    // Build selectors object (Markdown-only jobs need none, so blank rows are ignored there)
    const outputFormat = advanced.outputFormat || 'fields';
    const selectorsObj = {};
    for (const { key, value } of selectors) {
      if (outputFormat === 'markdown' && !key.trim() && !value.trim()) continue;
      if (!key.trim() || !value.trim()) {
        errors.selectors = 'All field names and selectors must be non-empty';
        break;
      }
      selectorsObj[key.trim()] = value.trim();
    }

    if (Object.keys(selectorsObj).length === 0 && outputFormat !== 'markdown') {
      errors.selectors = 'Please provide at least 1 valid selector pair';
    }
    if (outputFormat !== 'fields' && itemSelector.trim()) {
      errors.itemSelector = 'Markdown output covers whole pages: clear the item selector or choose "Fields only".';
      toast.error(errors.itemSelector);
    }

    const crawlProblem = crawlError(advanced.crawl);
    if (crawlProblem) {
      errors.crawl = crawlProblem;
      toast.error(crawlProblem);
    }

    setFormErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setLoading(true);
    try {
      const payload = {
        name: name.trim(),
        urls: validUrls,
        selectors: selectorsObj,
        fieldTypes: collectRules().fieldTypes,
        itemSelector: itemSelector.trim() || null,
        mode,
        aiFallback,
        ...extraPayload(),
      };

      if (isEdit) {
        await api.patch(`/jobs/${editId}`, payload);
        if (runNow) await api.post(`/jobs/${editId}/run`, {});
        toast.success(runNow ? 'Job saved and run started' : 'Job saved');
        navigate(`/jobs/${editId}`);
        return;
      }

      const response = await api.post('/jobs', { ...payload, runNow });
      toast.success('Job created successfully!');

      const createdJob = response.data?.job;
      if (createdJob?._id) {
        navigate(`/jobs/${createdJob._id}`);
      } else {
        navigate('/jobs');
      }
    } catch (err) {
      toast.error(err.friendlyMessage || (isEdit ? 'Failed to save job' : 'Failed to create job'));
    } finally {
      setLoading(false);
    }
  };

  if (loadingJob) {
    return (
      <div className="flex justify-center py-20" role="status" aria-live="polite">
        Loading job…
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Back button */}
      <div>
        <Link
          to="/jobs"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Jobs
        </Link>
      </div>

      <form onSubmit={handleSubmit}>
        <Card>
          <CardHeader>
            <CardTitle>{isEdit ? 'Edit Scraping Job' : 'Create Scraping Job'}</CardTitle>
            <CardDescription>
              Configure target URLs and CSS selectors for automated extraction.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6">
            {/* Job Name */}
            <Input
              label="Job Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Books to Scrape - Catalog"
              error={formErrors.name}
              required
            />

            {/* Target URLs */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="urls-textarea" className="block text-sm font-medium text-slate-700">
                  Target URLs (one per line)
                </label>
                <span
                  className={`text-xs font-medium ${
                    validUrls.length > 500
                      ? 'text-red-700 font-bold'
                      : validUrls.length > 0
                      ? 'text-slate-600'
                      : 'text-slate-500'
                  }`}
                >
                  {validUrls.length} / 500 valid URLs
                  {invalidCount > 0 && (
                    <span className="text-amber-700 ml-1">({invalidCount} invalid)</span>
                  )}
                </span>
              </div>
              <textarea
                id="urls-textarea"
                rows={6}
                value={rawUrls}
                onChange={(e) => setRawUrls(e.target.value)}
                placeholder="https://books.toscrape.com/catalogue/page-1.html&#10;https://books.toscrape.com/catalogue/page-2.html"
                className={`w-full px-3.5 py-2.5 text-sm font-mono bg-white border rounded-lg shadow-sm placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-600 focus:border-brand-600 transition-colors ${
                  formErrors.urls ? 'border-red-300 ring-1 ring-red-500' : 'border-slate-300'
                }`}
              />
              {formErrors.urls && <p className="text-xs text-red-700 mt-1">{formErrors.urls}</p>}
              <p className="text-xs text-slate-500">
                Enter up to 500 valid http:// or https:// URLs.
              </p>
            </div>

            {/* Item Selector (list extraction) */}
            <div className="space-y-1.5">
              <label htmlFor="item-selector" className="block text-sm font-medium text-slate-700">
                Item Selector <span className="font-normal text-slate-500">(optional, for lists)</span>
              </label>
              <input
                id="item-selector"
                type="text"
                value={itemSelector}
                onChange={(e) => setItemSelector(e.target.value)}
                placeholder="e.g. article.product_pod"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
              />
              <p className="text-xs text-slate-500">
                {itemSelector.trim() ? (
                  <>
                    Each element matching this selector becomes its own result row, and the field
                    selectors below are applied inside it. Use{' '}
                    <code className="bg-slate-100 px-1 rounded font-mono">@href</code> alone to read an
                    attribute of the item itself.
                  </>
                ) : (
                  'Leave empty to extract one row per page. Set it to scrape every product, post, or row on a listing page.'
                )}
              </p>
            </div>

            {/* Selector Editor */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="block text-sm font-medium text-slate-700">
                  Field Extraction Rules (Selectors)
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAddSelector}
                  className="text-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Field
                </Button>
              </div>

              {/* Selector attribute tip banner */}
              <div className="p-3 bg-amber-50/80 border border-amber-200/80 rounded-lg flex items-start gap-2.5 text-xs text-amber-900">
                <Info className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
                <div>
                  <strong className="font-semibold">Attribute Extraction:</strong> Use the{' '}
                  <code className="bg-amber-100/80 px-1 py-0.5 rounded font-mono">selector@attr</code>{' '}
                  syntax to extract HTML attributes instead of inner text (e.g.{' '}
                  <code className="bg-amber-100/80 px-1 py-0.5 rounded font-mono">a@href</code> or{' '}
                  <code className="bg-amber-100/80 px-1 py-0.5 rounded font-mono">img@src</code>).
                </div>
              </div>

              {/* Selector rows */}
              <div className="space-y-2">
                {selectors.map((item, index) => (
                  <div key={index} className="flex items-center gap-3">
                    <div className="flex-1">
                      <input
                        type="text"
                        value={item.key}
                        onChange={(e) => handleSelectorChange(index, 'key', e.target.value)}
                        placeholder="Field name (e.g. title)"
                        aria-label={`Field ${index + 1} name`}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
                        required={(advanced.outputFormat || 'fields') !== 'markdown'}
                      />
                    </div>
                    <div className="flex-1">
                      <input
                        type="text"
                        value={item.value}
                        onChange={(e) => handleSelectorChange(index, 'value', e.target.value)}
                        placeholder="CSS Selector (e.g. h1 or a@href)"
                        aria-label={`Field ${index + 1} CSS selector`}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
                        required={(advanced.outputFormat || 'fields') !== 'markdown'}
                      />
                    </div>
                    <select
                      value={item.type || 'text'}
                      onChange={(e) => handleSelectorChange(index, 'type', e.target.value)}
                      aria-label={`Field ${index + 1} type`}
                      title="Convert the value to this type"
                      className="px-2 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600"
                    >
                      <option value="text">Text</option>
                      <option value="number">Number</option>
                      <option value="url">URL</option>
                      <option value="date">Date</option>
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveSelector(index)}
                      className="text-slate-500 hover:text-red-700 hover:bg-red-50 p-2"
                      title="Remove field"
                      aria-label={`Remove field ${index + 1}${item.key ? ` (${item.key})` : ''}`}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
              {formErrors.selectors && (
                <p className="text-xs text-red-700 mt-1">{formErrors.selectors}</p>
              )}
              <p className="text-xs text-slate-500">
                Types convert values: <strong>Number</strong> turns &ldquo;£1,234.50&rdquo; into 1234.5,{' '}
                <strong>URL</strong> makes relative links absolute, <strong>Date</strong> stores an ISO date.
              </p>

              <SelectorPreview urls={validUrls} getRules={collectRules} />
            </div>

            {/* Output */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <label htmlFor="output-format" className="block text-sm font-medium text-slate-700">
                Output
              </label>
              <select
                id="output-format"
                value={advanced.outputFormat || 'fields'}
                onChange={(e) => setAdvanced((a) => ({ ...a, outputFormat: e.target.value }))}
                aria-describedby="output-format-help"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600"
              >
                <option value="fields">Fields only (from your selectors)</option>
                <option value="markdown">Markdown only (the page&rsquo;s main content)</option>
                <option value="both">Fields and Markdown</option>
              </select>
              <p id="output-format-help" className="text-xs text-slate-500">
                Markdown keeps a page&rsquo;s readable content (headings, text, links, tables), useful for search
                indexes and AI tools. It works on whole pages, so it cannot be combined with an item selector.
                {(advanced.outputFormat || 'fields') === 'markdown' && ' Field selectors are optional.'}
              </p>
            </div>

            {/* Scraping Mode Toggle */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <label className="block text-sm font-medium text-slate-700">Scraping Mode</label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-800">
                  <input
                    type="radio"
                    name="mode"
                    value="static"
                    checked={mode === 'static'}
                    onChange={() => setMode('static')}
                    className="text-brand-700 focus:ring-brand-600"
                  />
                  <span>Static (Fast HTML + Cheerio)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-slate-800">
                  <input
                    type="radio"
                    name="mode"
                    value="dynamic"
                    checked={mode === 'dynamic'}
                    onChange={() => setMode('dynamic')}
                    className="text-brand-700 focus:ring-brand-600"
                  />
                  <span>Dynamic (Headless Browser)</span>
                </label>
              </div>
              {mode === 'dynamic' && (
                <div className="pl-1 space-y-1">
                  <p className="text-xs text-slate-500">
                    Renders each page in Chrome so content added by JavaScript is visible. Slower than static mode; use
                    it only for sites that need it.
                  </p>
                  <label htmlFor="wait-for" className="block text-xs font-medium text-slate-700 pt-1">
                    Wait for element <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="wait-for"
                    type="text"
                    value={advanced.waitForSelector || ''}
                    onChange={(e) => setAdvanced((a) => ({ ...a, waitForSelector: e.target.value }))}
                    placeholder="e.g. div.quote"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
                  />
                </div>
              )}
            </div>

            {/* Proxy */}
            <div className="pt-2 border-t border-slate-100 space-y-1">
              <label className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-700 font-medium select-none">
                <input
                  type="checkbox"
                  checked={Boolean(advanced.useProxy)}
                  onChange={(e) => setAdvanced((a) => ({ ...a, useProxy: e.target.checked }))}
                  aria-describedby="proxy-help"
                  className="w-4 h-4 text-brand-700 rounded border-slate-300 focus:ring-brand-600"
                />
                <span>Fetch through a proxy</span>
              </label>
              <p id="proxy-help" className="text-xs text-slate-500 pl-6">
                Uses the proxies configured on the worker (PROXY_URLS), rotating between them. If none are configured, pages
                fail instead of being fetched directly.
              </p>
            </div>

            {/* AI Fallback Option */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-700 font-medium select-none">
                <input
                  type="checkbox"
                  checked={aiFallback}
                  onChange={(e) => setAiFallback(e.target.checked)}
                  className="w-4 h-4 text-brand-700 rounded focus:ring-brand-600 border-slate-300"
                />
                <span className="flex items-center gap-1.5">
                  <span>Enable AI Fallback (Self-healing extraction)</span>
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                </span>
              </label>
              {aiFallback && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-900">
                  <Sparkles className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
                  <div>
                    AI fallback uses Gemini to extract fields that selectors miss. Higher accuracy, small token cost.
                    {itemSelector.trim() && (
                      <p className="mt-1 font-medium">
                        Not applied to item lists yet: with an item selector, only your selectors are used.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Crawling */}
            <div className="pt-2 border-t border-slate-100">
              <CrawlField
                value={advanced.crawl}
                onChange={(crawl) => setAdvanced((a) => ({ ...a, crawl }))}
                error={crawlError(advanced.crawl)}
              />
            </div>

            {/* Schedule */}
            <div className="pt-2 border-t border-slate-100">
              <ScheduleField
                schedule={advanced.schedule || null}
                timezone={advanced.scheduleTimezone}
                onChange={(schedule, scheduleTimezone) =>
                  setAdvanced((a) => ({ ...a, schedule, scheduleTimezone }))
                }
              />
            </div>

            {/* Webhook */}
            <div className="pt-2 border-t border-slate-100 space-y-1">
              <label htmlFor="webhook-url" className="block text-sm font-medium text-slate-700">
                Webhook URL <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <input
                id="webhook-url"
                type="url"
                value={advanced.webhookUrl || ''}
                onChange={(e) => setAdvanced((a) => ({ ...a, webhookUrl: e.target.value }))}
                placeholder="https://example.com/hooks/firecrawl"
                aria-describedby="webhook-help"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-600 placeholder:text-slate-500"
              />
              <p id="webhook-help" className="text-xs text-slate-500">
                We POST a signed summary here whenever a run ends. The signing secret is on the job&rsquo;s Settings tab.
              </p>
            </div>

            {/* Run Immediately Option */}
            <div className="pt-2 border-t border-slate-100">
              <label className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-700 font-medium select-none">
                <input
                  type="checkbox"
                  checked={runNow}
                  onChange={(e) => setRunNow(e.target.checked)}
                  className="w-4 h-4 text-brand-700 rounded focus:ring-brand-600 border-slate-300"
                />
                <span>{isEdit ? 'Run the job after saving' : 'Trigger scrape run immediately after saving'}</span>
              </label>
            </div>
          </CardContent>

          <CardFooter>
            <Button to={isEdit ? `/jobs/${editId}` : '/jobs'} variant="outline">Cancel</Button>
            <Button type="submit" variant="primary" loading={loading}>
              {isEdit ? 'Save Changes' : 'Create & Save Job'}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </div>
  );
}

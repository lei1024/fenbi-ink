// Local HTTP mock OpenAI-compatible server for offline browser tests.
// The extension's real service worker sends real fetch() requests to 127.0.0.1,
// exercising prompt construction, headers, JSON parsing and IndexedDB caching.
const http = require('node:http');

function startMockServer() {
  const state = {
    calls: 0,
    reviews: [],
    reviewBodies: [],
    comparisonCase: null,
    sentAnswer: undefined,
    lastRequest: null,
    customHandler: null,
    requests: []
  };

  function lessonForAnalyze(mQuestion, comparisonHeader) {
    const comparisonCase = comparisonHeader ? JSON.parse(decodeURIComponent(comparisonHeader)) : state.comparisonCase;
    state.sentAnswer = mQuestion?.fenbiReference?.answer;
    if (comparisonCase) {
      const { independentAnswer, comparison } = comparisonCase;
      const choices = {};
      for (const [key] of (mQuestion?.options || [])) {
        choices[key] = { verdict: key === independentAnswer ? '正确' : '错误', why: '用于检查答案核对。' };
      }
      return { idea: '模拟解析。', independentAnswer, comparison, choices };
    }
    state.calls++;
    const n = state.calls;
    return {
      idea: '比较时间单位的换算。分析第' + n + '次',
      ideaFocus: '时间单位的换算',
      independentAnswer: 'A',
      choices: {
        A: { verdict: '应选（错误）', why: '一小时等于六十分钟。', whyFocus: '六十分钟', errorQuotes: ['十分钟'] },
        B: { verdict: '不选（正确）', why: '一分钟为六十秒。', errorQuotes: ['六十秒'] },
        C: { verdict: '不选（正确）', why: '表述正确。', whyFocus: '未出现的短语' },
        D: { verdict: '不选（正确）', why: '表述正确。' }
      }
    };
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'GET' && req.url.includes('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-model', display_name: 'Mock Model', modalities: { input: ['text', 'image'] } }] }));
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(404); res.end(); return;
      }
      let body = {};
      try { body = JSON.parse(raw); } catch (_) {}
      state.lastRequest = { url: req.url, headers: req.headers, body };
      state.requests.push({ url: req.url, body });

      if (state.customHandler) {
        const custom = state.customHandler({ url: req.url, headers: req.headers, body });
        if (custom) {
          res.writeHead(custom.status || 200, { 'Content-Type': 'application/json' });
          res.end(typeof custom.json === 'string' ? custom.json : JSON.stringify(custom.json));
          return;
        }
      }

      const isResponses = req.url.endsWith('/responses');
      const prompt = isResponses ? (body.instructions || '') : (body.messages?.[0]?.content || '');
      const userContent = isResponses ? body.input : body.messages?.[1]?.content;
      const firstText = typeof userContent === 'string' ? userContent :
        (Array.isArray(userContent) ? (userContent.find(p => p.type === 'text' || p.type === 'input_text')?.text || '') : '');

      let lesson;
      if (prompt.includes('只输出 JSON 对象 {"answer":"OK"}')) {
        lesson = { answer: 'OK' };
      } else if (prompt.includes('你是公考复盘教练')) {
        state.reviews.push(null); // placeholder replaced after parsing input JSON
        const jsonText = String(isResponses ? (Array.isArray(body.input) ? '' : body.input) : firstText).replace(/^题目 JSON：/, '');
        let review = {};
        try { review = JSON.parse(jsonText); } catch (_) {}
        state.reviews[state.reviews.length - 1] = review;
        state.reviewBodies.push(body);
        lesson = {
          idea: '先复习时间换算。复盘第' + state.reviews.length + '次',
          plan: [
            { topic: '时间单位', reason: '小时与分钟的换算有误。', practice: '把两小时换成分钟。', numbers: [1] },
            { topic: '无效引用', reason: '题号越界。', practice: '不应展示。', numbers: [99] }
          ]
        };
      } else {
        // Question JSON follows "题目 JSON：" in the user content (with or without appendix).
        let question = {};
        const idx = firstText.indexOf('{');
        if (idx >= 0) {
          const rest = firstText.slice(idx);
          try {
            // Stream-parse the first top-level JSON object.
            let depth = 0, end = -1, inStr = false, esc = false;
            for (let i = 0; i < rest.length; i++) {
              const ch = rest[i];
              if (esc) { esc = false; continue; }
              if (ch === '\\') { esc = true; continue; }
              if (ch === '"') { inStr = !inStr; continue; }
              if (inStr) continue;
              if (ch === '{') depth++;
              else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
            }
            if (end > 0) question = JSON.parse(rest.slice(0, end));
          } catch (_) {}
        }
        const caseIdx = firstText.indexOf('[MOCK_CASE]');
        if (caseIdx >= 0) {
          try {
            const mc = JSON.parse(firstText.slice(caseIdx + 11));
            state.comparisonCase = mc.mockCase || null;
          } catch (_) {}
          lesson = lessonForAnalyze(question, req.headers['x-mock-comparison']);
        } else {
          lesson = lessonForAnalyze(question, req.headers['x-mock-comparison']);
        }
      }

      const text = JSON.stringify(lesson);
      const usage = { prompt_tokens: 890, completion_tokens: 344, total_tokens: 1234 };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (isResponses) {
        res.end(JSON.stringify({
          status: 'completed', model: body.model || 'mock',
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
          usage: { input_tokens: 890, output_tokens: 344, total_tokens: 1234 }
        }));
      } else {
        res.end(JSON.stringify({
          model: body.model || 'mock',
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
          usage
        }));
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        port,
        origin: `http://127.0.0.1:${port}`,
        state,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

module.exports = { startMockServer };

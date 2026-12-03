import { app } from './app';
import { config } from './config';

// Fail fast instead of silently calling a hardcoded address: the AI service URL is deployment configuration.
if (!config.aiServiceUrl) throw new Error('AI_SERVICE_URL is required');

app.listen(config.port, () => console.log(`T.A.S.K. API listening on :${config.port}`));

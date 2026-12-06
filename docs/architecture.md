# Lock & Earn Architecture

## Target shape

Lock & Earn is moving from a frontend-heavy Firebase prototype to a modular monolith that can later split into microservices.

### Frontend

- Angular SPA for dashboard, focus timer, monk mode unlock, analytics, and settings
- Netlify-friendly static deployment
- Talks to a backend API for sessions, missions, analytics, scoring, and AI coaching

### Backend

- Node.js + Express modular monolith
- Route modules for users, sessions, missions, analytics, recall, and AI coach
- Business logic kept in isolated domain modules
- Replaceable persistence adapter

### Data layer

- Development mode: JSON-backed repository for rapid local progress
- Production target: PostgreSQL with migrations and indexed analytics queries
- Runtime selection through `DB_PROVIDER` / `DATABASE_URL`

### AI layer

- AI Productivity Coach endpoint under `/api/ai/coach`
- Current backend includes a fallback response when no `OPENAI_API_KEY` is configured
- Next phase should connect the OpenAI Responses API with structured inputs and output validation

## Request flow

1. User authenticates on the frontend.
2. Frontend syncs the user profile into the API.
3. Focus sessions are started and stopped through the API.
4. Backend scoring logic updates discipline score, XP, level, and streak state.
5. Analytics endpoints aggregate focus sessions and discipline history into dashboard summaries.
6. AI coach consumes the aggregated user snapshot and returns personalized recommendations.

## Modular monolith boundaries

- `auth`
- `users`
- `focus-sessions`
- `missions`
- `active-recall`
- `analytics`
- `ai-coach`

Each module owns its routes, validation, business rules, and repository access.

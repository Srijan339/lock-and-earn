# API Contract

## Health

### `GET /health`

Returns backend status.

### `GET /api/health`

Returns API status and whether AI is configured.

## Users

### `POST /api/users/upsert`

Request:

```json
{
  "id": "firebase-or-auth-user-id",
  "email": "user@example.com",
  "displayName": "Ava Sharma",
  "photoUrl": "https://..."
}
```

## Focus Sessions

### `POST /api/focus-sessions/start`

Request:

```json
{
  "userId": "user-123",
  "durationMinutes": 25,
  "mode": "focus",
  "taskId": null
}
```

### `POST /api/focus-sessions/:sessionId/stop`

Request:

```json
{
  "completed": true,
  "distractionCount": 1,
  "recallWordCount": 124,
  "stoppedAt": "2026-03-27T10:30:00.000Z"
}
```

Response includes updated session, user, discipline delta, and XP award.

## Missions

### `POST /api/missions`

### `PATCH /api/missions/:missionId`

## Active Recall

### `POST /api/active-recall`

Request:

```json
{
  "userId": "user-123",
  "taskDescription": "Review operating systems",
  "recallText": "Long recall response...",
  "wordCount": 120,
  "timeSpentSeconds": 420
}
```

## Analytics

### `GET /api/users/:userId/dashboard`

Returns the user snapshot, analytics summary, recent missions, and recall activity.

### `GET /api/analytics/:userId/summary`

Returns aggregated focus metrics, best focus hour, heatmap, and discipline history.

## AI Coach

### `POST /api/ai/coach`

Accepts a compact `userSnapshot` payload and returns personalized productivity insights.

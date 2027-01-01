# Product principles

Aura assists focus and meaningful progress. It starts with the person's present state rather than a backlog: one short check-in, one goal, one achievable next action. A person can stop after one response, leave a question unanswered, go back, or skip a step. No punishment for missing days, no invented observations, no score based on personal worth. Goal and state data belong to the authenticated user.

The first public candidate is a thin vertical slice, not a medical, diet, or comprehensive planning product. Three active goals, a check-in, an explicitly chosen next action, completion/skip, and a seven-day view are enough to test the concept. Optional AI integration uses MCP tools and the user's own eligible ChatGPT session. A personalized step is proposed and explicitly confirmed; no model must be called to make the app usable.

Architecture: one mobile-first browser UI also opens as a Telegram Mini App. One Worker and D1 database provide a shared service. Telegram Serverless handles the minimal bot entry and can support notifications once consent and data lifecycle are verified. No paid inference or automatic tier upgrade. Separate portable product code, synthetic examples, least-privilege identity boundaries, and a clean source release are required.

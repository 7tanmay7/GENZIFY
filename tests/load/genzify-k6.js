import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  scenarios: {
    browse_and_search: {
      executor: "ramping-vus",
      startVUs: 50,
      stages: [
        { duration: "1m", target: 500 },
        { duration: "2m", target: 2000 },
        { duration: "1m", target: 0 }
      ],
      gracefulRampDown: "30s"
    }
  },
  thresholds: {
    http_req_failed: ["rate<0.005"],
    "http_req_duration{endpoint:cached_read}": ["p(95)<200"],
    "http_req_duration{endpoint:search}": ["p(95)<500"],
    "http_req_duration{endpoint:health}": ["p(95)<100"]
  }
};

const BASE_URL = __ENV.API_URL || "http://localhost:4000";

export default function () {
  const health = http.get(`${BASE_URL}/health/live`, { tags: { endpoint: "health" } });
  check(health, { "health 200": (r) => r.status === 200 });

  const home = http.get(`${BASE_URL}/api/v1/recommendations/home`, {
    tags: { endpoint: "cached_read" }
  });
  check(home, { "home 200": (r) => r.status === 200 });

  const search = http.get(`${BASE_URL}/api/v1/search?q=doodh`, {
    tags: { endpoint: "search" }
  });
  check(search, { "search 200": (r) => r.status === 200 });

  sleep(0.5);
}

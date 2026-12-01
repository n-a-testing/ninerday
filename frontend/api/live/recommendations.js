import {identifyCrossPosts} from "../../src/identifyCrossPosts.mjs";

// Update the public calendar before asking the fitted model to rank its current rows.
const calendar = "https://spmwoqrgyjilbivzodxw.supabase.co/functions/v1/d5-live-calendar";
const model = "https://n-a-testing--charlotte-events-d4-api.us-east.modal.run/live/recommendations";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).end();
  const body = JSON.stringify(req.method === "GET" ? {} : req.body);
  const headers = {"Content-Type":"application/json"};
  const key = process.env.LIVE_FEED_ANON_KEY;
  if (!key) return res.status(503).json({error:"Calendar unavailable"});
  try {
    const feed = await fetch(calendar, {method:"POST", body, headers:{...headers, Authorization:"Bearer "+key, apikey:key},
      signal:AbortSignal.timeout(28000)});
    if (!feed.ok) return res.status(feed.status === 422 ? 422 : 503).json({error:"Calendar request failed"});
    const listing = await feed.json();
    if (req.body?.free_food_only || req.body?.source || ["browse","search"].includes(req.body?.view) || req.body?.until || req.body?.seen_ids?.length) return res.status(200).json(listing);
    try {
      const {view,until,seen_ids,free_food_only,...profile}=JSON.parse(body);
      const input = {...profile, as_of:listing.as_of};
      const personalized = input.interests?.length || input.saved_ids?.length || input.free_text?.trim();
      const ranked = await fetch(model, {method:"POST", body:JSON.stringify(input), headers,
        signal:AbortSignal.timeout(personalized ? 8000 : 2200)});
      if (ranked.ok) {
        const result = await ranked.json();
        if (result.mode === "model" && Array.isArray(result.results)) {
          res.setHeader("X-NinerDay-Ranker","modal");
          if(view!=="discover")return res.status(200).json(result);
          const ids=new Set(result.results.map(e=>e.event_id));
          const details=new Map(listing.results.map(e=>[e.event_id,e]));
          const blended=[...result.results.map(e=>({...details.get(e.event_id),...e})),...listing.results.filter(e=>!ids.has(e.event_id))];
          const crossPosts=identifyCrossPosts(blended);
          return res.status(200).json({...listing,mode:"model",model:result.model,results:blended.filter(event=>!crossPosts.has(event)).slice(0,input.limit||10)});
        }
      }
    } catch { /* Show current, date-ordered calendar results during a model outage. */ }
    return res.status(200).json(listing);
  } catch { return res.status(503).json({error:"Calendar temporarily unavailable"}); }
}

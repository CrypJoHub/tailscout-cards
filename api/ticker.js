import { fillImages } from './_images.js';
export default async function handler(req,res){
 try{const r=await fetch('https://tailscout-tau.vercel.app/api/ticker',{cache:'no-store'});const d=await r.json();await fillImages((d.tokens||[]).slice(0,40));res.setHeader('Cache-Control','no-store');res.status(r.status).json(d)}catch(e){res.status(502).json({error:'Live ticker unavailable'})}
}

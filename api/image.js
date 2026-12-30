export default async function handler(req,res){
 try{
  const u=new URL(req.query.url||'');
  if(!['assets.geckoterminal.com','coin-images.coingecko.com'].includes(u.hostname))return res.status(400).send('Bad image host');
  const r=await fetch(u,{cache:'force-cache'}); if(!r.ok)return res.status(r.status).send('Image unavailable');
  const buf=Buffer.from(await r.arrayBuffer());
  res.setHeader('Content-Type',r.headers.get('content-type')||'image/png');
  res.setHeader('Cache-Control','public,max-age=86400,s-maxage=86400');
  res.status(200).send(buf);
 }catch(e){res.status(502).send('Image unavailable')}
}

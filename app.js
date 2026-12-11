// Appli photo hors ligne : chaque photo et chaque fiche (nom, commentaire) entre dans une file locale
// (IndexedDB), envoyée au serveur Apps Script dès qu'il y a du réseau. Le serveur est idempotent :
// rejouer une opération ne crée pas de doublon.
"use strict";
function $(i){return document.getElementById(i);}
function st(t){$("st").textContent=t;}
function p2(x){return ("0"+x).slice(-2);}
function stamp(){var d=new Date();return "Salve "+p2(d.getDate())+"-"+p2(d.getMonth()+1)+"-"+d.getFullYear()+" "+p2(d.getHours())+"-"+p2(d.getMinutes());}
function load(k,def){try{return JSON.parse(localStorage.getItem(k))||def;}catch(e){return def;}}

/* Réglages : adresse du serveur, clé, nom du téléphone. Le lien d'installation les passe dans le #. */
var C=load("photoCfg",{u:"",t:"",dev:""});
(function(){var h=new URLSearchParams(location.hash.slice(1));
 if(h.get("u")&&h.get("t")){C.u=h.get("u");C.t=h.get("t");localStorage.setItem("photoCfg",JSON.stringify(C));history.replaceState(null,"",location.pathname);}})();
function ready(){return !!(C.u&&C.t&&C.dev);}
function showSetup(){$("cdev").value=C.dev;$("cu").value=C.u;$("ct").value=C.t;$("setup").hidden=false;$("main").hidden=true;}
$("save").onclick=function(){
 var u=$("cu").value.trim(),t=$("ct").value.trim(),dev=$("cdev").value.replace(/[\\\/:*?"<>|]/g,"").trim();
 if(!dev){$("cst").textContent="Donne un nom à ce téléphone (il sépare ses dossiers de ceux des autres).";return;}
 if(!/^https:\/\/script\.google(usercontent)?\.com\//.test(u)||!t){$("cst").textContent="Adresse ou clé manquante : ouvre le lien d'installation.";return;}
 C={u:u,t:t,dev:dev};localStorage.setItem("photoCfg",JSON.stringify(C));$("setup").hidden=true;$("main").hidden=false;pump();};
$("reglages").onclick=showSetup;

/* État courant : salve, n° d'objet, n° de photo dans l'objet. */
var S=load("photoState",null)||{sess:stamp(),n:1,k:0,label:"",com:""};
function save(){localStorage.setItem("photoState",JSON.stringify(S));}
function show(){$("sessname").textContent=S.sess;$("subj").textContent="F"+("00"+S.n).slice(-3);$("cnt").textContent=S.k;}

/* File d'envoi persistante. */
var db=null,Q=0;
function openDb(){return new Promise(function(ok,ko){var r=indexedDB.open("photos",1);
 r.onupgradeneeded=function(){r.result.createObjectStore("ops",{autoIncrement:true});};
 r.onsuccess=function(){ok(r.result);};r.onerror=function(){ko(r.error);};});}
function tx(mode,fn){return new Promise(function(ok,ko){var t=db.transaction("ops",mode),r=fn(t.objectStore("ops"));
 t.oncomplete=function(){ok(r.result);};t.onerror=function(){ko(t.error);};t.onabort=function(){ko(t.error);};});}
function add(op){return tx("readwrite",function(s){return s.add(op);});}
function del(key){return tx("readwrite",function(s){return s.delete(key);});}
function count(){return tx("readonly",function(s){return s.count();});}
function first(){return new Promise(function(ok,ko){var r=db.transaction("ops").objectStore("ops").openCursor();
 r.onsuccess=function(){var c=r.result;ok(c?{key:c.key,op:c.value}:null);};r.onerror=function(){ko(r.error);};});}
function refresh(){return count().then(function(c){Q=c;$("q").textContent=c;rafInfo();});}

function send(op){
 var ctl=new AbortController(),to=setTimeout(function(){ctl.abort();},120000);
 // text/plain : pas de pré-requête CORS, Apps Script n'en gère pas.
 return fetch(C.u,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({t:C.t,op:op}),signal:ctl.signal})
  .then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json();})
  .then(function(j){if(!j.ok)throw new Error(j.error||"refus du serveur");})
  .finally(function(){clearTimeout(to);});}

var running=false,delay=5000,timer=null;
function pump(){if(running||!db||!ready())return;clearTimeout(timer);
 if(!navigator.onLine){st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");return;}
 running=true;
 first().then(function(it){
  if(!it){running=false;delay=5000;st(Q?"":"Tout est envoyé ✓");return refresh();}
  st("Envoi… ("+Q+" en attente)");
  return send(it.op).then(function(){return del(it.key);}).then(function(){delay=5000;running=false;return refresh();}).then(pump);
 }).catch(function(e){running=false;refresh();
  st("Envoi impossible ("+(e&&e.message||e)+"). Gardé sur le téléphone, nouvel essai dans "+Math.round(delay/1000)+" s.");
  timer=setTimeout(pump,delay);delay=Math.min(delay*2,60000);});}
window.addEventListener("online",function(){delay=5000;pump();});
window.addEventListener("offline",function(){st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");});
document.addEventListener("visibilitychange",function(){if(!document.hidden){delay=5000;pump();}});

function enqueue(op){op.dev=C.dev;return add(op).then(refresh).then(pump)
 .catch(function(e){st("Photo NON enregistrée : "+(e&&e.message||e));});}

/* Photos : n° réservé à la prise, pour ne pas glisser dans l'objet suivant. */
function reserve(){var t={sess:S.sess,n:S.n,k:++S.k};save();show();return t;}
function finish(t,d){if(t.n===S.n&&t.sess===S.sess){var i=document.createElement("img");i.src=d;$("thumbs").appendChild(i);}
 t.b64=d.split(",")[1];enqueue(t);}
function toJpeg(src,w,h,q){var k=Math.min(1,2000/Math.max(w,h)),c=document.createElement("canvas");
 c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext("2d").drawImage(src,0,0,c.width,c.height);return c.toDataURL("image/jpeg",q);}
function shrink(file,t){var img=new Image(),url=URL.createObjectURL(file);
 img.onload=function(){URL.revokeObjectURL(url);finish(t,toJpeg(img,img.width,img.height,0.85));};
 img.onerror=function(){URL.revokeObjectURL(url);st("Image illisible : "+file.name);};
 img.src=url;}
function take(){var fs=[].slice.call(this.files);this.value="";fs.forEach(function(f){shrink(f,reserve());});}
$("file").onchange=take;$("gal").onchange=take;
$("shot").onclick=function(){$("file").click();};
$("gbtn").onclick=function(){$("gal").click();};

/* Nom et commentaire : mis en file à chaque modification. */
function meta(){S.label=$("label").value.trim();S.com=$("com").value.trim();save();
 enqueue({sess:S.sess,n:S.n,label:S.label,comment:S.com});}
function metaPending(){return $("label").value.trim()!==S.label||$("com").value.trim()!==S.com;}
$("label").onchange=meta;$("com").onchange=meta;
function clearObject(){$("label").value="";$("com").value="";$("thumbs").innerHTML="";}
function next(){if(metaPending())meta();S.n++;S.k=0;S.label="";S.com="";save();clearObject();show();st("Prêt pour l'objet suivant");rafInfo();}
$("next").onclick=next;
$("sess").onclick=function(){var n=prompt("Nom de la nouvelle salve :",stamp());if(n===null||!n.trim())return;
 if(metaPending())meta();S={sess:n.replace(/[\\\/:*?"<>|]/g,"").trim(),n:1,k:0,label:"",com:""};save();clearObject();show();st("Nouvelle salve : "+S.sess);};

/* Mode rafale : caméra dans la page, aucune sortie vers l'appli photo du téléphone. */
var stream=null,vd=$("v");
function rafInfo(){$("rafinfo").textContent=$("subj").textContent+" : "+S.k+" photo(s)"+(Q?" · "+Q+" en attente d'envoi":" · tout est envoyé");}
$("rafb").onclick=function(){$("raf").hidden=false;rafInfo();
 navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:3840},height:{ideal:2160}},audio:false})
  .then(function(s){stream=s;vd.srcObject=s;})
  .catch(function(e){$("rafinfo").textContent="Caméra indisponible ("+e.name+"). Utilise Ajouter depuis la galerie.";});};
$("rshot").onclick=function(){if(!vd.videoWidth)return;
 finish(reserve(),toJpeg(vd,vd.videoWidth,vd.videoHeight,0.88));vd.style.opacity=0.2;setTimeout(function(){vd.style.opacity=1;},120);rafInfo();};
$("rnext").onclick=next;
$("rend").onclick=function(){if(stream)stream.getTracks().forEach(function(t){t.stop();});stream=null;vd.srcObject=null;$("raf").hidden=true;};

/* Démarrage. */
$("label").value=S.label;$("com").value=S.com;show();
if(ready())$("main").hidden=false;else showSetup();
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js");
openDb().then(function(d){db=d;return refresh();}).then(pump)
 .catch(function(e){$("warn").textContent="Stockage local indisponible ("+(e&&e.message||e)+") : les photos ne peuvent pas être gardées.";});

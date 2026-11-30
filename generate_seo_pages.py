import os
import json
import base64
import re
from datetime import datetime

# Rutas
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PRODUCTS_FILE = os.path.join(BASE_DIR, 'products.js')
P_DIR = os.path.join(BASE_DIR, 'p')
SITEMAP_FILE = os.path.join(BASE_DIR, 'sitemap.xml')

# Asegurarse de que el directorio /p/ existe
if not os.path.exists(P_DIR):
    os.makedirs(P_DIR)

def read_products():
    with open(PRODUCTS_FILE, 'r', encoding='utf-8') as f:
        content = f.read()
    
    # Extraer el JSON
    json_str = content.replace('const PRODUCTS_DATA = ', '').strip()
    if json_str.endswith(';'):
        json_str = json_str[:-1]
        
    return json.loads(json_str)

def decode_base64(encoded_str):
    try:
        return base64.b64decode(encoded_str).decode('utf-8')
    except:
        return encoded_str

def escape_html(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;").replace("'", "&#39;")

def get_site_base_url():
    base_url = "https://todoparteshorizonte.com/"
    try:
        config_path = os.path.join(os.path.dirname(BASE_DIR), 'config.json')
        if os.path.exists(config_path):
            with open(config_path, 'r', encoding='utf-8') as f:
                config = json.load(f)
                if "base_url" in config and config["base_url"].strip():
                    url = config["base_url"].strip()
                    if not url.endswith("/"):
                        url += "/"
                    return url
    except:
        pass
    return base_url

import sqlite3

def load_db_config_and_prices(products):
    db_path = os.path.join(os.path.dirname(BASE_DIR), 'inventario.db')
    if not os.path.exists(db_path):
        return {}, {}
        
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # 1. Load active config
    config = {}
    try:
        row = cursor.execute("SELECT tasa_bcv, tasa_usdt, modo_precio, porcentaje_incremento FROM configuracion WHERE id = 1").fetchone()
        if row:
            config = dict(row)
    except Exception as e:
        print(f"Error loading config from DB: {e}")
        
    # 2. Check if normalized
    is_normalized = False
    try:
        cursor.execute("SELECT id FROM repuestos LIMIT 1")
        is_normalized = True
    except sqlite3.OperationalError:
        pass
        
    # 3. Fetch linked items data
    product_db_data = {}
    
    # Collect all linked ids
    all_linked_ids = []
    for p in products:
        linked = p.get('linked_ids', [])
        if linked:
            all_linked_ids.extend([int(x) for x in linked if str(x).isdigit()])
            
    if all_linked_ids:
        placeholders = ",".join(["?"] * len(all_linked_ids))
        if is_normalized:
            query = f"""
                SELECT 
                    r.id AS id,
                    rv.precio_venta_usd AS precio_venta_usd,
                    rv.existencia AS existencia,
                    r.medida_variante AS medida_variante
                FROM repuestos r
                LEFT JOIN repuesto_variantes rv ON rv.id_repuesto = r.id
                WHERE r.id IN ({placeholders})
            """
        else:
            query = f"""
                SELECT 
                    id,
                    precio_venta_usd,
                    existencia,
                    medida_variante
                FROM inventario
                WHERE id IN ({placeholders})
            """
            
        try:
            # We want unique IDs to avoid duplicate parameters
            unique_linked_ids = list(set(all_linked_ids))
            placeholders = ",".join(["?"] * len(unique_linked_ids))
            query = query.replace(f"IN ({','.join(['?'] * len(all_linked_ids))})", f"IN ({placeholders})")
            rows = cursor.execute(query, unique_linked_ids).fetchall()
            for r in rows:
                p_data = dict(r)
                p_id = p_data['id']
                if p_id not in product_db_data:
                    product_db_data[p_id] = []
                product_db_data[p_id].append(p_data)
        except Exception as e:
            print(f"Error loading products details from DB: {e}")
            
    conn.close()
    return config, product_db_data

def calculate_price_bs(base_price_usd, config, tc=None):
    rate = float(tc) if (tc and float(tc) > 0) else float(config.get('tasa_usdt', 1.0) or 1.0)
    base = float(base_price_usd or 0.0)
    return round(base * rate, 2)

def format_bs(amount):
    if amount is None or amount <= 0:
        return ""
    formatted = f"{float(amount):,.2f}"
    return f"Bs. {formatted.replace(',', 'X').replace('.', ',').replace('X', '.')}"


# ---------------------------------------------------------------------------
# Rediseño de páginas de producto (/p): estilos y script propios (prefijo pp-)
# ---------------------------------------------------------------------------
PP_CSS = """
        /* ===== PÁGINA DE PRODUCTO (pp-*) ===== */
        .pp-container { max-width: 1120px; margin: 0 auto; padding: 0 20px 56px; }
        .pp-card {
            display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
            background: #12141a; border: 1px solid rgba(255,255,255,0.07);
            border-radius: 20px; overflow: hidden; margin-top: 6px;
            box-shadow: 0 24px 60px -30px rgba(0,0,0,0.8);
        }
        .pp-media {
            position: relative; background: #0b0d11; padding: 24px;
            border-right: 1px solid rgba(255,255,255,0.06);
            display: flex; flex-direction: column;
        }
        .pp-stage { flex: 1; display: flex; align-items: center; justify-content: center; padding: 34px 0 18px; min-height: 380px; }
        .pp-img {
            max-width: 88%; max-height: 480px; width: auto; height: auto; object-fit: contain;
            border-radius: 14px; filter: drop-shadow(0 16px 30px rgba(0,0,0,0.5));
        }
        .pp-badge {
            position: absolute; top: 18px; left: 20px; z-index: 5;
            display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
            font-size: 11px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase;
            background: rgba(37,211,102,0.12); border: 1px solid rgba(37,211,102,0.25); color: #25d366;
        }
        .pp-badge.out { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.25); color: #ef4444; }
        .pp-badge.combo { background: rgba(255,106,0,0.14); border-color: rgba(255,106,0,0.35); color: #ff8a3d; }
        .pp-badge i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; box-shadow: 0 0 6px currentColor; }
        .pp-trust {
            display: flex; justify-content: center; gap: 18px; flex-wrap: wrap; padding-top: 14px;
            border-top: 1px solid rgba(255,255,255,0.05); font-size: 12px; color: var(--text-secondary);
        }
        .pp-trust span { display: inline-flex; align-items: center; gap: 6px; }
        .pp-trust svg { width: 14px; height: 14px; fill: var(--accent-orange); }
        .pp-info { padding: 30px 34px 28px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }
        .pp-meta { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
        .pp-cat { font-size: 11.5px; font-weight: 700; letter-spacing: 0.9px; text-transform: uppercase; color: var(--accent-orange); }
        .pp-share {
            display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
            background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); color: var(--text-secondary);
            border-radius: 8px; padding: 5px 10px; font-size: 11.5px; transition: var(--transition);
        }
        .pp-share svg { width: 13px; height: 13px; fill: currentColor; }
        .pp-share:hover { border-color: var(--accent-orange); color: #fff; }
        .pp-title { font-size: 32px; font-weight: 900; line-height: 1.15; letter-spacing: -0.4px; color: #fff; }
        .pp-rating { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13.5px; color: var(--text-secondary); }
        .pp-stars { display: inline-flex; gap: 2px; }
        .pp-stars svg { width: 15px; height: 15px; fill: #ff9800; }
        .pp-rating strong { color: #fff; }
        .pp-rating a { color: var(--text-secondary); text-decoration: none; border-bottom: 1px dashed rgba(255,255,255,0.2); }
        .pp-rating a:hover { color: var(--accent-orange); }
        .pp-label { font-size: 11px; font-weight: 700; letter-spacing: 0.6px; text-transform: uppercase; color: var(--text-secondary); }
        .pp-oem { display: flex; flex-direction: column; gap: 8px; }
        .pp-chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .pp-chip {
            display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
            font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; color: #cbd5e1;
            background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09);
            border-radius: 7px; padding: 4px 9px; transition: var(--transition);
        }
        .pp-chip svg { width: 11px; height: 11px; fill: currentColor; opacity: 0.6; }
        .pp-chip:hover { border-color: var(--accent-orange); color: #fff; background: rgba(255,106,0,0.08); }
        .pp-price { display: flex; flex-direction: column; gap: 6px; padding: 14px 0; border-top: 1px solid rgba(255,255,255,0.06); border-bottom: 1px solid rgba(255,255,255,0.06); }
        .pp-price-row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
        .pp-from { font-size: 12px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.5px; }
        .pp-cur { font-size: 24px; font-weight: 800; color: var(--accent-orange); }
        .pp-amount { font-size: 42px; font-weight: 900; color: #fff; line-height: 1; letter-spacing: -0.8px; }
        .pp-amount.out { color: #ff4d4f; font-size: 38px; }
        .pp-amount.combo { color: var(--accent-orange); font-size: 34px; }
        .pp-stock { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 600; color: #25d366; }
        .pp-stock svg { width: 15px; height: 15px; fill: currentColor; flex-shrink: 0; }
        .pp-specs { display: flex; flex-direction: column; gap: 10px; }
        .pp-step-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .pp-step-badge {
            display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 6px;
            font-size: 10px; font-weight: 800; letter-spacing: 0.4px; text-transform: uppercase; margin-right: 6px;
            background: rgba(255,106,0,0.18); color: var(--accent-orange); border: 1px solid rgba(255,106,0,0.45);
        }
        .pp-step-badge.done { background: rgba(37,211,102,0.15); color: #25d366; border-color: rgba(37,211,102,0.35); }
        .pp-pills { display: flex; flex-wrap: wrap; gap: 8px; }
        .pp-pill {
            min-width: 54px; height: 38px; padding: 0 14px; display: inline-flex; align-items: center; justify-content: center;
            border-radius: 9px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09);
            font-weight: 800; font-size: 13.5px; color: #e5e7eb; cursor: pointer; transition: var(--transition);
        }
        .pp-pill.active { background: var(--accent-orange); border-color: var(--accent-orange); color: #fff; box-shadow: 0 4px 14px rgba(255,106,0,0.35); }
        .pp-pill.out { opacity: 0.45; cursor: not-allowed; border-style: dashed; color: var(--text-muted); }
        .pp-pill.out small { font-size: 10px; color: #ff4d4f; margin-left: 4px; }
        .pp-brands { display: flex; flex-direction: column; gap: 8px; }
        .pp-brand-card {
            display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 14px;
            border-radius: 12px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.09);
            cursor: pointer; transition: var(--transition);
        }
        .pp-brand-card.selected { border-color: var(--accent-orange); background: rgba(255,106,0,0.08); }
        .pp-brand-name { font-weight: 800; font-size: 14px; color: #fff; }
        .pp-brand-stock { font-size: 11.5px; color: #25d366; font-weight: 600; }
        .pp-brand-price { font-weight: 900; font-size: 16px; color: #fff; }
        .pp-btn.pending { opacity: 0.72; filter: saturate(0.35); border-style: dashed; }
        .pp-actions { display: flex; gap: 10px; margin-top: 4px; }
        .pp-btn {
            height: 50px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; gap: 9px;
            font-size: 15px; font-weight: 800; cursor: pointer; text-decoration: none; border: 1px solid transparent; transition: var(--transition);
        }
        .pp-btn svg { width: 19px; height: 19px; fill: currentColor; flex-shrink: 0; }
        .pp-btn-wa { flex: 1.4; background: #25d366; color: #06240f; box-shadow: 0 10px 26px -10px rgba(37,211,102,0.7); }
        .pp-btn-wa:hover { background: #2fe477; transform: translateY(-1px); }
        .pp-btn-add { flex: 1; background: rgba(255,106,0,0.08); color: #ffa24d; border-color: rgba(255,106,0,0.35); }
        .pp-btn-add:hover { background: rgba(255,106,0,0.16); color: #fff; transform: translateY(-1px); }
        .pp-lbl-mob { display: none; }
        .pp-policies-micro { font-size: 12px; color: var(--text-muted); line-height: 1.5; margin-top: 2px; }
        .pp-policies-micro strong { color: var(--text-secondary); }
        .pp-policies-micro a { color: var(--accent-orange); text-decoration: none; font-weight: 600; }
        .pp-policies-micro a:hover { text-decoration: underline; }
        .pp-section { margin-top: 22px; background: #12141a; border: 1px solid rgba(255,255,255,0.07); border-radius: 16px; padding: 22px 24px; }
        .pp-h2 { font-size: 15px; font-weight: 800; letter-spacing: 0.7px; text-transform: uppercase; color: #fff; margin-bottom: 14px; display: flex; align-items: center; gap: 10px; }
        .pp-h2::before { content: ""; width: 3px; height: 16px; border-radius: 2px; background: var(--accent-orange); }
        .pp-kv { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 10px; }
        .pp-kv:last-child { margin-bottom: 0; }
        .pp-kv .pp-label { min-width: 78px; }
        .pp-tags { display: flex; flex-wrap: wrap; gap: 8px; }
        .pp-tag { padding: 5px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; background: rgba(255,106,0,0.08); border: 1px solid rgba(255,106,0,0.25); color: #ffb070; }
        .pp-tag.eng { background: rgba(37,211,102,0.08); border-color: rgba(37,211,102,0.25); color: #5be38f; }
        .pp-tag.yr { background: rgba(255,255,255,0.05); border-color: rgba(255,255,255,0.12); color: #e5e7eb; }
        .pp-desc p { font-size: 14.5px; line-height: 1.7; color: var(--text-secondary); }
        .pp-desc strong { color: #e5e7eb; }
        .pp-strip { margin-top: 22px; display: grid; grid-template-columns: repeat(3, 1fr); background: #12141a; border: 1px solid rgba(255,255,255,0.07); border-radius: 16px; overflow: hidden; }
        .pp-strip-item { display: flex; gap: 12px; align-items: flex-start; padding: 18px 20px; border-right: 1px solid rgba(255,255,255,0.06); }
        .pp-strip-item:last-child { border-right: 0; }
        .pp-strip-item svg { width: 20px; height: 20px; fill: var(--accent-orange); flex-shrink: 0; margin-top: 2px; }
        .pp-strip-item strong { display: block; color: #fff; font-size: 13.5px; margin-bottom: 3px; }
        .pp-strip-item span { font-size: 12.5px; line-height: 1.5; color: var(--text-secondary); }
        .pp-faq details { border-top: 1px solid rgba(255,255,255,0.06); }
        .pp-faq details:first-of-type { border-top: 0; }
        .pp-faq summary { cursor: pointer; list-style: none; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 15px 0; font-size: 14.5px; font-weight: 700; color: #fff; }
        .pp-faq summary::-webkit-details-marker { display: none; }
        .pp-faq summary svg { width: 18px; height: 18px; fill: var(--text-secondary); transition: transform 0.25s ease; flex-shrink: 0; }
        .pp-faq details[open] summary svg { transform: rotate(180deg); fill: var(--accent-orange); }
        .pp-faq p { padding: 0 0 16px; font-size: 13.5px; line-height: 1.65; color: var(--text-secondary); }
        .pp-footer-bottom { text-align: center; padding: 16px 20px; border-top: 1px solid rgba(255,255,255,0.06); font-size: 12px; color: var(--text-muted); }

        @media (max-width: 900px) {
            .pp-card { grid-template-columns: 1fr; }
            .pp-media { border-right: 0; border-bottom: 1px solid rgba(255,255,255,0.06); padding: 14px 14px 12px; }
            .pp-stage { min-height: 0; padding: 30px 0 10px; }
            .pp-img { max-height: 260px; max-width: 78%; }
            .pp-trust { display: none; }
            .pp-info { padding: 18px 18px 22px; gap: 14px; }
            .pp-title { font-size: 24px; }
            .pp-amount { font-size: 34px; }
            .pp-cur { font-size: 20px; }
            .pp-oem .pp-chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: 0 -18px; padding: 0 18px 2px; }
            .pp-oem .pp-chips::-webkit-scrollbar { display: none; }
            .pp-chip { flex-shrink: 0; }
            .pp-pill { flex: 1; min-width: 50px; height: 40px; padding: 0 8px; }
            .pp-section { padding: 18px 16px; }
            .pp-strip { grid-template-columns: 1fr; }
            .pp-strip-item { border-right: 0; border-bottom: 1px solid rgba(255,255,255,0.06); }
            .pp-strip-item:last-child { border-bottom: 0; }
            .pp-actions {
                position: fixed; left: 0; right: 0; bottom: 0; z-index: 60; margin: 0;
                padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
                background: rgba(11,13,17,0.92); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
                border-top: 1px solid rgba(255,255,255,0.08);
            }
            .pp-btn { height: 48px; font-size: 14px; }
            .pp-btn-wa { flex: 1.45; }
            .pp-btn-add { flex: 0 0 auto; min-width: 86px; padding: 0 12px; }
            .pp-lbl-desk { display: none; }
            .pp-lbl-mob { display: inline; font-size: 13px; }
            body { padding-bottom: 86px; }
            .fab-whatsapp { bottom: 96px !important; }
        }
        @media (max-width: 640px) {
            header .header-container { flex-direction: row !important; justify-content: space-between !important; align-items: center !important; padding: 10px 14px !important; gap: 8px !important; }
            header .brand-lockup { flex-direction: row !important; text-align: left !important; gap: 8px !important; }
            header .logo-image { width: 34px !important; height: 34px !important; }
            header .logo-title { font-size: 13px !important; }
            header .logo-subtitle { display: none !important; }
            header .social-links { gap: 6px !important; }
            header .social-btn { width: 30px !important; height: 30px !important; }
            .pp-container { padding: 0 12px 40px; }
        }
"""

PP_JS = r"""<script>
(function () {
    document.querySelectorAll('.pp-chip[data-oem]').forEach(function (chip) {
        chip.addEventListener('click', function () {
            var code = chip.getAttribute('data-oem'), orig = chip.innerHTML;
            if (typeof trackEvent === 'function') {
                trackEvent('copiar_oem', { codigo_oem: code, origen: 'ficha_seo' });
            }
            if (!navigator.clipboard) { return; }
            navigator.clipboard.writeText(code).then(function () {
                chip.innerHTML = code + ' <svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>';
                chip.style.color = '#25d366';
                setTimeout(function () { chip.innerHTML = orig; chip.style.color = ''; }, 1500);
            });
        });
    });
    var sh = document.getElementById('ppShareBtn');
    if (sh) {
        sh.addEventListener('click', function () {
            if (typeof trackEvent === 'function') {
                trackEvent('compartir_producto', { origen: 'ficha_seo' });
            }
            if (!navigator.clipboard) { return; }
            var t = sh.querySelector('span'), o = t.textContent;
            navigator.clipboard.writeText(location.href.split('?')[0]).then(function () {
                t.textContent = '¡Copiado!';
                setTimeout(function () { t.textContent = o; }, 1800);
            });
        });
    }
    var waBtnTop = document.querySelector('.pp-btn-wa');
    var addBtnTop = document.getElementById('btnAddProduct');
    function parseInitWa() {
        if (!waBtnTop) return;
        var origHref = waBtnTop.getAttribute('href') || '';
        var qIdx = origHref.indexOf('?text=');
        waBtnTop.dataset.baseWaUrl = qIdx >= 0 ? origHref.slice(0, qIdx) : origHref;
        if (qIdx >= 0) {
            try { waBtnTop.dataset.baseMsg = decodeURIComponent(origHref.slice(qIdx + 6)); }
            catch (e) { waBtnTop.dataset.baseMsg = ''; }
        }
        var initPriceBs = 0;
        if (addBtnTop && addBtnTop.dataset && addBtnTop.dataset.pvar) {
            try {
                var pv = JSON.parse(addBtnTop.dataset.pvar);
                if (pv && pv.price_bs) initPriceBs = Number(pv.price_bs) || 0;
            } catch (e) {}
        }
        waBtnTop.dataset.priceBs = String(initPriceBs);
    }
    parseInitWa();
    window.__ppRefreshWa = function () {
        if (!waBtnTop || waBtnTop.dataset.pendingVariant === '1') return;
        var baseUrl = waBtnTop.dataset.baseWaUrl || '';
        var baseMsg = waBtnTop.dataset.baseMsg || '';
        var priceBs = Number(waBtnTop.dataset.priceBs || 0);
        if (!baseUrl || !baseMsg) return;
        var addon = (window.TPHDelivery && typeof window.TPHDelivery.formatWhatsAppAddon === 'function')
            ? window.TPHDelivery.formatWhatsAppAddon('product', priceBs)
            : '';
        var fullMsg = addon ? (baseMsg + '\n' + addon) : baseMsg;
        waBtnTop.setAttribute('href', baseUrl + '?text=' + encodeURIComponent(fullMsg));
    };
    function initPpDeliveryMount() {
        var delMount = document.getElementById('ppDeliveryMount');
        if (delMount && window.TPHDelivery && typeof window.TPHDelivery.mount === 'function') {
            window.TPHDelivery.mount('product', delMount, {
                basePath: '../',
                onChange: window.__ppRefreshWa
            });
        }
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initPpDeliveryMount);
    } else {
        initPpDeliveryMount();
    }
    if (waBtnTop) {
        waBtnTop.addEventListener('click', function (e) {
            if (waBtnTop.dataset.pendingVariant === '1') {
                e.preventDefault();
                var mountEl = document.getElementById('ppVariantsMount');
                if (mountEl) mountEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                return;
            }
            if (window.TPHDelivery && typeof window.TPHDelivery.validate === 'function') {
                var check = window.TPHDelivery.validate('product');
                if (!check.valid) {
                    e.preventDefault();
                    return;
                }
            }
            window.__ppRefreshWa();
            if (typeof trackEvent === 'function') {
                var d = (addBtnTop && addBtnTop.dataset) ? addBtnTop.dataset : {};
                var titleNode = document.querySelector('h1.pp-title, h1');
                var catNode = document.querySelector('.pp-cat');
                var fallbackId = window.location.pathname.split('/').pop().replace('.html', '');
                trackEvent('consultar_producto_whatsapp', {
                    item_id: d.pid || fallbackId,
                    nombre_producto: d.pdesc || (titleNode ? titleNode.textContent.trim() : ''),
                    categoria: d.pcat || (catNode ? catNode.textContent.trim() : ''),
                    origen: 'ficha_seo'
                });
            }
        });
    }
    var mount = document.getElementById('ppVariantsMount');
    if (!mount) return;
    var raw = mount.getAttribute('data-variants');
    if (!raw) return;
    var variants = [];
    try { variants = JSON.parse(raw); } catch (e) { return; }
    if (!variants || variants.length <= 1) return;
    var hasStock = function (v) { return Number(v.price_bs || 0) > 0 && Number(v.stock || 0) > 0; };
    var availAll = variants.filter(hasStock);
    if (availAll.length === 0) return;
    var uniq = function (arr) { return arr.filter(function (v, i, a) { return v && a.indexOf(v) === i; }); };
    var tipos = uniq(variants.map(function (v) { return v.tipo || ''; }));
    var lados = uniq(variants.map(function (v) { return v.lado || ''; }));
    var medidas = uniq(variants.map(function (v) { return v.medida || ''; }));
    var needTipo = tipos.length > 1, needLado = lados.length > 1, needMedida = medidas.length > 1;
    var guided = needTipo || needLado || needMedida || availAll.length > 1;
    if (!guided) return;
    var activeTipo = tipos.length === 1 ? tipos[0] : null;
    var activeLado = lados.length === 1 ? lados[0] : null;
    var activeMedida = medidas.length === 1 ? medidas[0] : null;
    var selected = null;
    var priceBox = document.querySelector('.pp-price');
    var waBtn = document.querySelector('.pp-btn-wa');
    var addBtn = document.getElementById('btnAddProduct');
    var origWaHref = waBtn ? waBtn.getAttribute('href') : '';
    function render() {
        var tReady = !needTipo || !!activeTipo;
        var lReady = tReady && (!needLado || !!activeLado);
        var mReady = lReady && (!needMedida || !!activeMedida);
        var pool = mReady ? availAll.filter(function (v) {
            return (!needTipo || v.tipo === activeTipo) && (!needLado || v.lado === activeLado) && (!needMedida || v.medida === activeMedida);
        }) : [];
        if (mReady && (needTipo || needLado || needMedida) && pool.length === 1) { selected = pool[0]; }
        else if (!mReady || (selected && pool.indexOf(selected) === -1)) { selected = null; }
        var html = '', step = 1;
        if (needTipo) {
            html += '<div class="pp-specs"><div class="pp-step-head"><span class="pp-label"><span class="pp-step-badge ' + (activeTipo ? 'done' : '') + '">Paso ' + (step++) + '</span>Versión / Ranura</span></div><div class="pp-pills">' +
                tipos.map(function (t) {
                    var ok = availAll.some(function (v) { return v.tipo === t; });
                    return '<button type="button" class="pp-pill ' + (activeTipo === t ? 'active' : '') + ' ' + (!ok ? 'out' : '') + '" data-t="' + t + '" ' + (!ok ? 'disabled' : '') + '>' + t + (!ok ? '<small>(Agotado)</small>' : '') + '</button>';
                }).join('') + '</div></div>';
        }
        if (needLado && tReady) {
            html += '<div class="pp-specs"><div class="pp-step-head"><span class="pp-label"><span class="pp-step-badge ' + (activeLado ? 'done' : '') + '">Paso ' + (step++) + '</span>Lado del Vehículo</span></div><div class="pp-pills">' +
                lados.map(function (l) {
                    var ok = availAll.some(function (v) { return (!needTipo || v.tipo === activeTipo) && v.lado === l; });
                    var lbl = l === 'Derecho' ? 'Lado Derecho (RH)' : (l === 'Izquierdo' ? 'Lado Izquierdo (LH)' : l);
                    return '<button type="button" class="pp-pill ' + (activeLado === l ? 'active' : '') + ' ' + (!ok ? 'out' : '') + '" data-l="' + l + '" ' + (!ok ? 'disabled' : '') + '>' + lbl + (!ok ? '<small>(Agotado)</small>' : '') + '</button>';
                }).join('') + '</div></div>';
        }
        if (needMedida && lReady) {
            html += '<div class="pp-specs"><div class="pp-step-head"><span class="pp-label"><span class="pp-step-badge ' + (activeMedida ? 'done' : '') + '">Paso ' + (step++) + '</span>Medida del Motor</span></div><div class="pp-pills">' +
                medidas.map(function (m) {
                    var ok = availAll.some(function (v) { return (!needTipo || v.tipo === activeTipo) && (!needLado || v.lado === activeLado) && v.medida === m; });
                    return '<button type="button" class="pp-pill ' + (activeMedida === m ? 'active' : '') + ' ' + (!ok ? 'out' : '') + '" data-m="' + m + '" ' + (!ok ? 'disabled' : '') + '>' + m + (!ok ? '<small>(Agotado)</small>' : '') + '</button>';
                }).join('') + '</div></div>';
        }
        if (mReady && pool.length > 0) {
            html += '<div class="pp-specs"><div class="pp-step-head"><span class="pp-label"><span class="pp-step-badge ' + (selected ? 'done' : '') + '">Paso ' + step + '</span>Marcas Disponibles</span></div><div class="pp-brands">' +
                pool.map(function (v, idx) {
                    var isSel = selected === v;
                    return '<div class="pp-brand-card ' + (isSel ? 'selected' : '') + '" data-idx="' + idx + '"><div><div class="pp-brand-name">' + (v.brand || 'Estándar') + '</div><div class="pp-brand-stock">Stock verificado (' + v.stock + ' disp.)</div></div><div class="pp-brand-price">' + v.price_fmt + '</div></div>';
                }).join('') + '</div></div>';
        }
        mount.innerHTML = html;
        mount.querySelectorAll('[data-t]').forEach(function (b) { b.onclick = function () { activeTipo = b.getAttribute('data-t'); activeLado = lados.length === 1 ? lados[0] : null; activeMedida = medidas.length === 1 ? medidas[0] : null; selected = null; render(); }; });
        mount.querySelectorAll('[data-l]').forEach(function (b) { b.onclick = function () { activeLado = b.getAttribute('data-l'); activeMedida = medidas.length === 1 ? medidas[0] : null; selected = null; render(); }; });
        mount.querySelectorAll('[data-m]').forEach(function (b) { b.onclick = function () { activeMedida = b.getAttribute('data-m'); selected = null; render(); }; });
        mount.querySelectorAll('[data-idx]').forEach(function (c) { c.onclick = function () { selected = pool[parseInt(c.getAttribute('data-idx'), 10)]; render(); }; });
        if (priceBox) {
            if (!selected) {
                var pLbl = !tReady ? 'la versión' : (!lReady ? 'el lado' : (!mReady ? 'la medida' : 'la marca'));
                priceBox.innerHTML = '<div class="pp-price-row"><span class="pp-amount combo" style="font-size:22px;">Selecciona tus opciones ↓</span></div><div class="pp-stock" style="color:#ff914d;"><span>Selecciona ' + pLbl + ' abajo para verificar existencia y ver tu precio</span></div>';
                if (waBtn) { waBtn.dataset.pendingVariant = '1'; waBtn.classList.add('pending'); waBtn.querySelector('span').textContent = 'Selecciona ' + pLbl + ' arriba ↑'; }
                if (addBtn) { addBtn.classList.add('pending'); }
            } else {
                var numTxt = (selected.price_fmt || '').replace(/^Bs\.\s*/, '');
                priceBox.innerHTML = '<div class="pp-price-row"><span class="pp-cur">Bs.</span><span class="pp-amount">' + numTxt + '</span></div><div class="pp-stock"><svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg><span>Disponible en tienda física (Boleíta Sur)</span></div>';
                if (waBtn) {
                    waBtn.dataset.pendingVariant = '0';
                    waBtn.classList.remove('pending');
                    var hasP = Number(selected.price_bs || 0) > 0;
                    waBtn.querySelector('span').textContent = hasP ? 'Pedir por WhatsApp' : 'Consultar por WhatsApp';
                    var waBase = (origWaHref || '').split('?')[0];
                    var pTitle = (addBtn && addBtn.dataset && addBtn.dataset.pdesc) || (document.querySelector('h1') ? document.querySelector('h1').textContent.trim() : '');
                    var canonEl = document.querySelector('link[rel="canonical"]');
                    var pUrl = canonEl ? canonEl.href : window.location.href;
                    var specParts = [];
                    if (selected.tipo) specParts.push('Versión ' + selected.tipo);
                    if (selected.lado) specParts.push('Lado ' + selected.lado);
                    if (selected.medida) specParts.push('Medida ' + selected.medida);
                    if (selected.brand) specParts.push('Marca ' + selected.brand);
                    var specStr = specParts.length ? ' (' + specParts.join(' / ') + ')' : '';
                    var waMsg = hasP
                        ? '¡Hola! Quiero pedir el repuesto: *' + pTitle + '*' + specStr + '. Precio: ' + selected.price_fmt + '. ¿Me confirman disponibilidad?\nEnlace: ' + pUrl
                        : '¡Hola! Me interesa consultar por el repuesto: *' + pTitle + '*' + specStr + '. Precio: Consultar. ¿Tienen disponibilidad inmediata?\nEnlace: ' + pUrl;
                    waBtn.dataset.baseWaUrl = waBase;
                    waBtn.dataset.baseMsg = waMsg;
                    waBtn.dataset.priceBs = String(selected.price_bs || 0);
                    waBtn.setAttribute('href', waBase ? (waBase + '?text=' + encodeURIComponent(waMsg)) : origWaHref);
                    if (typeof window.__ppRefreshWa === 'function') window.__ppRefreshWa();
                }
                if (addBtn) { addBtn.classList.remove('pending'); }
            }
        }
    }
    if (addBtn) {
        addBtn.removeAttribute('onclick');
        addBtn.addEventListener('click', function () {
            if (!selected) { mount.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return; }
            if (typeof window.addToCart === 'function') {
                var d = addBtn.dataset;
                window.addToCart(d.pid, d.pdesc, d.pcat, d.pimg, selected);
            }
        });
    }
    render();
})();
</script>"""


def pp_medida_key(m):
    """Orden de medidas: STD primero y luego numérico creciente."""
    u = str(m).strip().upper()
    if u.startswith('STD') or u in ('STANDARD', 'ESTANDAR', 'ESTÁNDAR'):
        return (0, 0.0, u)
    mm = re.match(r'^([0-9]+(?:[.,][0-9]+)?)', u)
    if mm:
        return (1, float(mm.group(1).replace(',', '.')), u)
    return (2, 0.0, u)


def build_canonical_slug_map(products):
    """Mapea cada slug al slug canónico principal cuando existen clones exactos (misma descripción y mismo OEM)."""
    groups = {}
    for p in products:
        slug = (p.get('slug') or '').strip()
        if not slug:
            continue
        desc_key = (p.get('description') or '').strip().upper()
        oem_key = (p.get('oem') or '').strip().upper()
        groups.setdefault((desc_key, oem_key), []).append(slug)
    canonical_map = {}
    for slugs in groups.values():
        primary = sorted(slugs, key=lambda s: (bool(re.search(r'-\d+$', s)), len(s), s))[0]
        for s in slugs:
            canonical_map[s] = primary
    return canonical_map


def generate_pages(data):
    def to_title_case(text):
        if not text:
            return ""
        def cap_word(w):
            if '-' in w:
                return '-'.join(p.capitalize() for p in w.split('-'))
            return w.capitalize()
        return ' '.join(cap_word(w) for w in text.split())

    def extract_compatibility(desc):
        desc_upper = desc.upper()
        
        # 1. Detectar Vehículos
        vehicles = []
        if "D-MAX" in desc_upper or "DMAX" in desc_upper:
            vehicles.append("Chevrolet Luv D-Max")
        elif "LUV" in desc_upper:
            vehicles.append("Chevrolet Luv")
        
        if "CARIBE" in desc_upper:
            vehicles.append("Isuzu Caribe 442")
        if "RODEO" in desc_upper:
            vehicles.append("Isuzu Rodeo")
        if "TROOPER" in desc_upper:
            vehicles.append("Isuzu Trooper")
            
        if not vehicles:
            if "ISUZU" in desc_upper:
                vehicles.append("Isuzu")
            elif "CHEVROLET" in desc_upper:
                vehicles.append("Chevrolet")
            else:
                vehicles.append("Chevrolet / Isuzu")

        # 2. Detectar Motorización
        engines = []
        # Buscar patrones de motores decimales (1.0L a 6.0L)
        motor_matches = re.findall(r'\b([1-5]\.\d|6\.0)\b', desc_upper)
        for m in motor_matches:
            engines.append(f"Motor {m}L")
            
        # Buscar códigos de Caribe/Luv
        if "G-200" in desc_upper or "G200" in desc_upper:
            if "G-2000" not in desc_upper and "G2000" not in desc_upper:
                engines.append("Motor G200 (2.0L)")
        if "G-2000" in desc_upper or "G2000" in desc_upper:
            engines.append("Motor G2000 (2.0L)")
            
        if "2000" in desc_upper and "G-2000" not in desc_upper and "G2000" not in desc_upper:
            if "CARIBE" in desc_upper:
                engines.append("Motor 2.0L (2000 cc)")
        if "2300" in desc_upper:
            engines.append("Motor 2.3L (2300 cc)")
        if "2600" in desc_upper:
            engines.append("Motor 2.6L (2600 cc)")
            
        engine_str = " / ".join(engines) if engines else None

        # 3. Detectar Años
        years = []
        # Rangos de 2 o 4 dígitos (ej. 83-88, 1983-1988, 97-02, 05-14)
        range_match = re.search(r'\b(\d{2,4})-(\d{2,4})\b', desc_upper)
        if range_match:
            y1, y2 = range_match.groups()
            y1_full = y1 if len(y1) == 4 else (f"19{y1}" if int(y1) > 50 else f"20{y1}")
            y2_full = y2 if len(y2) == 4 else (f"19{y2}" if int(y2) > 50 else f"20{y2}")
            years.append(f"{y1_full} - {y2_full}")
        else:
            # Años sueltos de 4 dígitos
            year_matches = re.findall(r'\b(19\d{2}|20\d{2})\b', desc_upper)
            filtered_years = []
            for y in year_matches:
                if y in ["2000", "2300", "2600"] and "CARIBE" in desc_upper:
                    continue
                filtered_years.append(y)
            if filtered_years:
                years.append(", ".join(filtered_years))
                
        year_str = years[0] if years else None
        
        return {
            "vehicles": " / ".join(vehicles),
            "vehicles_list": vehicles,
            "engines": engine_str,
            "years": year_str
        }

    def get_related_products_html(current_product, all_products, base_url, canonical_map=None):
        import random
        import html
        current_id = current_product.get('id')
        current_cat = current_product.get('category', '')
        current_desc = current_product.get('description', '')
        
        # Extraer compatibilidad del producto actual
        current_compat = extract_compatibility(current_desc)
        current_vehicles = set(current_compat["vehicles_list"])
        
        # Categorizar por prioridad
        priority_1 = [] # Misma Categoría Y Mismo Vehículo
        priority_2 = [] # Misma Categoría
        priority_3 = [] # Mismo Vehículo
        priority_4 = [] # Resto
        
        uuid_pattern = re.compile(r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$')
        
        for p in all_products:
            p_id = p.get('id')
            if p_id == current_id:
                continue
                
            p_slug = p.get('slug')
            if not p_slug or uuid_pattern.match(p_slug) or p_slug == p_id:
                continue
            if canonical_map and canonical_map.get(p_slug, p_slug) != p_slug:
                continue
                
            p_cat = p.get('category', '')
            p_desc = p.get('description', '')
            p_compat = extract_compatibility(p_desc)
            p_vehicles = set(p_compat["vehicles_list"])
            
            same_category = (p_cat == current_cat)
            same_vehicle = not current_vehicles.isdisjoint(p_vehicles)
            
            if same_category and same_vehicle:
                priority_1.append(p)
            elif same_category:
                priority_2.append(p)
            elif same_vehicle:
                priority_3.append(p)
            else:
                priority_4.append(p)
                
        # Barajar de forma determinista usando el ID como semilla
        try:
            seed_val = int(current_id)
        except:
            seed_val = hash(str(current_id))
            
        rng = random.Random(seed_val)
        rng.shuffle(priority_1)
        rng.shuffle(priority_2)
        rng.shuffle(priority_3)
        rng.shuffle(priority_4)
        
        candidates = (priority_1 + priority_2 + priority_3 + priority_4)[:4]
        
        html_cards = []
        for p in candidates:
            p_slug = p.get('slug')
            p_desc = p.get('description', '')
            p_cat = p.get('category', '')
            p_img = p.get('image_path', '').replace('./assets', '/assets')
            p_oem_raw = p.get('oem', '')
            
            p_oem = [part.strip() for part in re.split(r'[/,]', p_oem_raw) if part.strip()]
            oem_text = p_oem[0] if p_oem else ""
            
            oem_badge = f'<div class="related-oem">OEM: {html.escape(oem_text)}</div>' if oem_text else ""
            
            # Escapar valores para HTML
            escaped_desc = html.escape(p_desc)
            escaped_cat = html.escape(p_cat)
            
            card_html = f"""
                <a href="/p/{p_slug}" class="related-card">
                    <div class="related-img-wrapper">
                        <img src="..{p_img}" alt="Repuesto {escaped_desc} original" class="related-img" loading="lazy" width="200" height="170" onerror="if(!this.dataset.retried){{this.dataset.retried='1';this.src=this.src.split('?')[0]+'?v='+Date.now();}}">
                    </div>
                    <div class="related-content">
                        <span class="category-badge" style="margin-bottom: 4px; align-self: flex-start; display: block;"><span style="font-size: 10px; padding: 2px 8px; line-height: 1.2;">{escaped_cat}</span></span>
                        <div class="related-title" title="{escaped_desc}">{escaped_desc}</div>
                        {oem_badge}
                        <div class="related-footer">
                            <span>Ver Detalle</span>
                            <svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: currentColor;"><path d="M5 13h11.86l-5.43 5.43 1.42 1.42L21.14 12l-8.29-8.29-1.42 1.42L16.86 11H5v2z"/></svg>
                        </div>
                    </div>
                </a>"""
            html_cards.append(card_html)
            
        return "\n".join(html_cards)

    GOOGLE_REVIEWS = [
        {"author": "Olimpo González", "body": "Gracias por sus servicios. Los recomiendo. Compré los repuestos de mi camioneta luv dmax y todo de calidad."},
        {"author": "Ramon Villarroel", "body": "Excelente atención al cliente son lo máximo en repuestos. Todos los repuestos de mi caribe nuevos, los felicito sigan así confiando en Venezuela."},
        {"author": "Santos Marquez Valera", "body": "Muy buena atención. Repuestos de calidad..."},
        {"author": "Luis Rejon", "body": "Todo para mi dmax a la mano buena atención y rápida respuesta"},
        {"author": "Wences Rodríguez", "body": "Puedo decir que hay mucha responsabilidad en el servicio y buena atención. Excelente."},
        {"author": "José Manuel Madriz Diaz", "body": "Excelente repuestos para vehículos."}
    ]

    products = data.get('products', []) if isinstance(data, dict) else []
    if not products:
        print("⚠️ Advertencia: Lista de productos vacía. No se modificará la carpeta /p/ ni se eliminarán páginas estáticas.")
        return

    data_tc = data.get('tc') if isinstance(data, dict) else None
    whatsapp_encoded = data.get('whatsapp_number', '')
    whatsapp_number = decode_base64(whatsapp_encoded)
    
    instagram_encoded = data.get('instagram_url', '')
    instagram_url = decode_base64(instagram_encoded)
    facebook_encoded = data.get('facebook_url', '')
    facebook_url = decode_base64(facebook_encoded)
    maps_encoded = data.get('maps_url', '')
    maps_url = decode_base64(maps_encoded)
    reviews_encoded = data.get('reviews_url', '')
    reviews_url = decode_base64(reviews_encoded)
    ga_encoded = data.get('google_analytics_id', '')
    ga_id = decode_base64(ga_encoded)
    meta_encoded = data.get('meta_pixel_id', '')
    meta_id = decode_base64(meta_encoded)
    
    base_url = get_site_base_url()
    
    # Usar logo .webp por defecto con fallback en el HTML
    logo_ext = ".webp"
    logo_type = "image/webp"
        
    ga_script = f"""
    <!-- Google Analytics, Meta Pixel y Telemetría Unificada -->
    <script>
      window.GA_ID = "{ga_id}";
      window.META_PIXEL_ID = "{meta_id}";
    </script>
    <script src="../analytics.js?v=1"></script>
    <script>
      window.addEventListener('load', function() {{
        setTimeout(function() {{
          if (typeof forceInitAnalytics === 'function') forceInitAnalytics();
          if (typeof trackEvent === 'function') {{
            trackEvent('page_view', {{ path: window.location.pathname }});

            var addBtn = document.getElementById('btnAddProduct');
            var titleEl = document.querySelector('h1.pp-title, h1.product-title, h1');
            var catBadge = document.querySelector('.pp-cat, .category-badge span');
            var prodImg = document.querySelector('.pp-img, .product-img');

            var fallbackSlug = window.location.pathname.split('/').pop().replace('.html', '');
            var pId = (addBtn && addBtn.dataset && addBtn.dataset.pid) ? addBtn.dataset.pid : fallbackSlug;
            var pName = (addBtn && addBtn.dataset && addBtn.dataset.pdesc) ? addBtn.dataset.pdesc : (titleEl ? titleEl.innerText.trim() : '');
            var pCat = (addBtn && addBtn.dataset && addBtn.dataset.pcat) ? addBtn.dataset.pcat : (catBadge ? catBadge.innerText.trim() : '');
            var pPhoto = prodImg ? prodImg.getAttribute('src') : '';

            if (pId) {{
              trackEvent('view_item', {{
                item_id: pId,
                item_name: pName,
                item_category: pCat,
                image_path: pPhoto
              }});
            }}
          }}
        }}, 500);
      }});
    </script>"""
    
    template = """<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://static.cloudflareinsights.com https://connect.facebook.net; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self' https://todoparteshorizonte.com https://www.todoparteshorizonte.com https://todoparteshorizonte.pages.dev https://*.pages.dev https://www.google-analytics.com https://analytics.google.com https://stats.g.doubleclick.net https://cloudflareinsights.com https://www.facebook.com;">
    <title>{title_description}</title>
    <meta name="description" content="{meta_description}">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="{base_url}p/{clean_filename}">
    <link rel="shortcut icon" href="../favicon.ico" type="image/x-icon">
    <link rel="icon" href="../favicon.ico" type="image/x-icon">
    <link rel="icon" href="../assets/favicon-32x32.png" type="image/png" sizes="32x32">
    <link rel="icon" href="../assets/favicon-48x48.png" type="image/png" sizes="48x48">
    <link rel="icon" href="../assets/favicon-96x96.png" type="image/png" sizes="96x96">
    <link rel="icon" href="../assets/favicon-192x192.png" type="image/png" sizes="192x192">
    <link rel="apple-touch-icon" href="../assets/apple-touch-icon.png">
    
    <!-- Open Graph -->
    <meta property="og:title" content="{title_description}">
    <meta property="og:site_name" content="Todo Partes Horizonte">
    <meta property="og:description" content="{meta_description}">
    <meta property="og:image" content="{image_url_seo}">
    <meta property="og:url" content="{base_url}p/{clean_filename}">
    <meta property="og:type" content="product">
    
    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{title_description}">
    <meta name="twitter:description" content="{meta_description}">
    <meta name="twitter:image" content="{image_url_seo}">
    
    <!-- JSON-LD -->
    <script type="application/ld+json">
    {{
      "@context": "https://schema.org/",
      "@type": "Product",
      "name": "{description}",
      "image": "{image_url_seo}",
      "description": "{schema_description}",
      "sku": "{sku}",
      "mpn": {mpn_code},
      "brand": {{
        "@type": "Brand",
        "name": "{brand_schema_name}"
      }},
      "itemCondition": "https://schema.org/NewCondition",
      {schema_compatibility_json}
      "offers": {{
        "@type": "Offer",
        "price": "{price_bs}",
        "priceCurrency": "VES",
        "availability": "{availability}",
        "url": "{base_url}p/{clean_filename}",
        "seller": {{
          "@type": "AutoPartsStore",
          "@id": "{base_url}#store",
          "name": "Todo Partes Horizonte",
          "telephone": "+{whatsapp_number}",
          "url": "{base_url}",
          "image": "{base_url}assets/logo{logo_ext}",
          "priceRange": "$$",
          "address": {{
            "@type": "PostalAddress",
            "streetAddress": "Av. Principal de Boleíta Sur",
            "addressLocality": "Caracas",
            "addressRegion": "Miranda",
            "addressCountry": "VE"
          }}
        }},
        "shippingDetails": {{
          "@type": "OfferShippingDetails",
          "shippingDestination": {{
            "@type": "DefinedRegion",
            "addressCountry": "VE"
          }}
        }},
        "hasMerchantReturnPolicy": {{
          "@type": "MerchantReturnPolicy",
          "applicableCountry": "VE",
          "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
          "merchantReturnDays": 10,
          "returnMethod": "https://schema.org/ReturnInStore",
          "merchantReturnLink": "{base_url}politicas"
        }}
      }},
      "aggregateRating": {{
        "@type": "AggregateRating",
        "ratingValue": "4.7",
        "reviewCount": "138"
      }},
      "review": {{
        "@type": "Review",
        "author": {{
          "@type": "Person",
          "name": "{review_author}"
        }},
        "reviewRating": {{
          "@type": "Rating",
          "ratingValue": "5"
        }},
        "reviewBody": "{review_body}"
      }}
    }}
    </script>
    <script type="application/ld+json">
    {{
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [
        {{
          "@type": "Question",
          "name": "¿Tienen disponibilidad de este repuesto {description}?",
          "acceptedAnswer": {{
            "@type": "Answer",
            "text": "Sí, contamos con disponibilidad en almacén de {description} en Caracas. Te recomendamos contactarnos por WhatsApp para confirmar stock y coordinar tu entrega o retiro personal."
          }}
        }},
        {{
          "@type": "Question",
          "name": "¿Dónde puedo comprar este repuesto en Caracas?",
          "acceptedAnswer": {{
            "@type": "Answer",
            "text": "Puedes retirar tu repuesto en nuestra sede física ubicada en Boleíta Sur, Caracas. También realizamos envíos nacionales cobro en destino."
          }}
        }},
        {{
          "@type": "Question",
          "name": "¿Hacen envíos al interior de Venezuela?",
          "acceptedAnswer": {{
            "@type": "Answer",
            "text": "Sí, hacemos envíos a nivel nacional a través de agencias de encomienda confiables como Zoom, Tealca, MRW y Domesa con cobro en destino."
          }}
        }}
      ]
    }}
    </script>
    <script type="application/ld+json">
    {{
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        {{
          "@type": "ListItem",
          "position": 1,
          "name": "Inicio",
          "item": "{base_url}"
        }},
        {{
          "@type": "ListItem",
          "position": 2,
          "name": "{category}",
          "item": "{base_url}#{category_slug}"
        }},
        {{
          "@type": "ListItem",
          "position": 3,
          "name": "{description}",
          "item": "{base_url}p/{clean_filename}"
        }}
      ]
    }}
    </script>{ga_script}
    <link rel="preload" href="../assets/fonts/outfit-variable.woff2" as="font" type="font/woff2" crossorigin>
    <script defer src="../delivery_zones.js?v=1"></script>
    <script defer src="../delivery.min.js?v=2"></script>
    <script defer src="../cart.js?v=6"></script>
    <style>
        @font-face {{
            font-family: 'Outfit';
            src: url('../assets/fonts/outfit-variable.woff2') format('woff2');
            font-weight: 100 900;
            font-style: normal;
            font-display: swap;
        }}
        :root {{
            --bg-primary: #0a0a0c;
            --bg-secondary: #111116;
            --bg-card: rgba(17,17,22,0.7);
            --accent-orange: #ff6a00;
            --accent-orange-hover: #f05a18;
            --accent-green: #25d366;
            --accent-green-hover: #128c7e;
            --text-primary: #ffffff;
            --text-secondary: #9ea0a8;
            --text-muted: #5e6068;
            --border-color: rgba(255,255,255,0.05);
            --border-glow: rgba(255,106,0,0.15);
            --glass-shadow: 0 8px 32px 0 rgba(0,0,0,0.37);
            --transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        }}

        /* Ocultar flecha nativa de details/summary para el desplegable de OEM */
        .oem-details summary::-webkit-details-marker {{
            display: none !important;
        }}
        .oem-details summary {{
            list-style: none !important;
            outline: none;
        }}

        * {{
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: 'Outfit', sans-serif;
            -webkit-tap-highlight-color: transparent;
        }}

        body {{
            background-color: var(--bg-primary);
            color: var(--text-primary);
            min-height: 100vh;
            overflow-x: hidden;
            background-image: 
                radial-gradient(circle at 50% 50%, transparent 30%, var(--bg-primary) 85%),
                linear-gradient(rgba(255, 106, 0, 0.015) 1px, transparent 1px),
                linear-gradient(90deg, rgba(255, 106, 0, 0.015) 1px, transparent 1px);
            background-size: 100% 100%, 32px 32px, 32px 32px;
            padding-top: 100px;
            padding-bottom: 40px;
            position: relative;
            display: flex;
            flex-direction: column;
        }}

        body::before, body::after {{
            content: "";
            position: fixed;
            width: 60vw;
            height: 60vw;
            border-radius: 50%;
            background: radial-gradient(circle, rgba(255, 106, 0, 0.035) 0%, rgba(255, 106, 0, 0) 70%);
            filter: blur(80px);
            z-index: -1;
            pointer-events: none;
            will-change: transform;
            transform: translate3d(0, 0, 0);
        }}

        body::before {{
            top: -15vw;
            left: -15vw;
            animation: driftFirst 25s infinite alternate ease-in-out;
        }}

        body::after {{
            bottom: -15vw;
            right: -15vw;
            background: radial-gradient(circle, rgba(255, 106, 0, 0.025) 0%, rgba(255, 106, 0, 0) 70%);
            animation: driftSecond 30s infinite alternate ease-in-out;
        }}

        @keyframes driftFirst {{
            0% {{ transform: translate3d(0, 0, 0) scale(1); }}
            50% {{ transform: translate3d(8vw, 12vw, 0) scale(1.1); }}
            100% {{ transform: translate3d(-4vw, 6vw, 0) scale(0.9); }}
        }}

        @keyframes driftSecond {{
            0% {{ transform: translate3d(0, 0, 0) scale(1.1); }}
            50% {{ transform: translate3d(-10vw, -8vw, 0) scale(0.95); }}
            100% {{ transform: translate3d(5vw, -12vw, 0) scale(1.05); }}
        }}
        @media (max-width: 900px) {{
            body::before, body::after {{
                display: none;
                animation: none;
            }}
        }}

        ::-webkit-scrollbar {{
            width: 8px;
            height: 8px;
        }}
        ::-webkit-scrollbar-track {{
            background: var(--bg-primary);
        }}
        ::-webkit-scrollbar-thumb {{
            background: #22222a;
            border-radius: 4px;
        }}
        ::-webkit-scrollbar-thumb:hover {{
            background: var(--accent-orange);
        }}

        header {{
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            z-index: 100;
            background: linear-gradient(to right, rgba(10, 10, 12, 0.92) 35%, rgba(10, 10, 12, 0.75) 100%);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            border-bottom: 1px solid var(--border-color);
            padding: 12px 24px;
            box-shadow: 0 4px 30px rgba(0, 0, 0, 0.25);
        }}

        .header-container {{
            max-width: 1200px;
            margin: 0 auto;
            display: flex;
            justify-content: space-between;
            align-items: center;
            width: 100%;
        }}

        .brand-lockup {{
            display: flex;
            align-items: center;
            gap: 14px;
            text-decoration: none;
            color: inherit;
        }}

        .logo-image {{
            height: 52px;
            width: 52px;
            border-radius: 50%;
            border: 2px solid rgba(255, 106, 0, 0.4);
            background: rgba(10, 10, 12, 0.85);
            box-shadow: 0 4px 15px rgba(255, 106, 0, 0.2);
            object-fit: cover;
            padding: 2px;
        }}

        .brand-text {{
            display: flex;
            flex-direction: column;
            align-items: flex-start;
        }}

        .logo-title {{
            font-size: 20px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 1.5px;
            color: #ffffff;
            line-height: 1.15;
            margin: 0;
        }}

        .logo-title span {{
            color: var(--accent-orange);
            background: linear-gradient(135deg, #ffaa00 0%, #ff6a00 50%, #ff3c00 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            font-weight: 900;
        }}

        .logo-subtitle {{
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: var(--text-secondary);
        }}

        .social-links {{
            display: flex;
            gap: 8px;
        }}

        .social-btn {{
            display: flex;
            align-items: center;
            justify-content: center;
            width: 36px;
            height: 36px;
            border-radius: 50%;
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid var(--border-color);
            color: var(--text-secondary);
            transition: var(--transition);
            text-decoration: none;
        }}

        .social-btn svg {{
            width: 16px;
            height: 16px;
            fill: currentColor;
        }}

        .social-btn:hover {{
            color: #fff;
            transform: translateY(-2px);
        }}

        .social-btn.instagram:hover {{
            background: linear-gradient(45deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%);
            border-color: transparent;
            box-shadow: 0 0 10px rgba(225, 48, 108, 0.4);
        }}

        .social-btn.facebook:hover {{
            background: #1877f2;
            border-color: transparent;
            box-shadow: 0 0 10px rgba(24, 119, 242, 0.4);
        }}

        .social-btn.maps:hover {{
            background: #ea4335;
            border-color: transparent;
            box-shadow: 0 0 10px rgba(234, 67, 53, 0.4);
        }}

        .social-btn.reviews:hover {{
            background: #f4b400;
            border-color: transparent;
            box-shadow: 0 0 10px rgba(244, 180, 0, 0.4);
            color: #0c0c0e;
        }}

        .container {{
            max-width: 1100px;
            width: 100%;
            margin: 0 auto;
            padding: 24px;
            flex-grow: 1;
        }}

        .breadcrumbs {{
            display: flex;
            align-items: center;
            gap: 8px;
            list-style: none;
            font-size: 13px;
            color: var(--text-secondary);
            margin-bottom: 24px;
            flex-wrap: wrap;
            padding: 0;
        }}

        .breadcrumbs a {{
            color: var(--text-secondary);
            text-decoration: none;
            transition: var(--transition);
        }}

        .breadcrumbs a:hover {{
            color: var(--accent-orange);
        }}

        .breadcrumbs li:not(:last-child)::after {{
            content: "/";
            margin-left: 8px;
            color: var(--text-muted);
        }}

        .breadcrumbs li:last-child {{
            color: var(--text-primary);
            font-weight: 600;
        }}

        .product-layout {{
            display: grid;
            grid-template-columns: 1fr;
            gap: 32px;
            margin-bottom: 40px;
        }}

        @media (min-width: 768px) {{
            .product-layout {{
                grid-template-columns: 1.1fr 1.2fr;
                gap: 48px;
                align-items: flex-start;
            }}
        }}

        .image-card {{
            background: var(--bg-card);
            border: 1px solid var(--border-color);
            border-radius: 20px;
            padding: 16px;
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            box-shadow: var(--glass-shadow);
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            overflow: hidden;
            aspect-ratio: 1;
        }}

        .image-card::after {{
            content: '';
            position: absolute;
            inset: 0;
            border-radius: 20px;
            padding: 1px;
            background: linear-gradient(135deg, rgba(255, 106, 0, 0.3), transparent 60%);
            -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            -webkit-mask-composite: xor;
            mask-composite: exclude;
            pointer-events: none;
        }}

        .product-img {{
            max-width: 100%;
            max-height: 100%;
            object-fit: contain;
            border-radius: 12px;
            transition: transform 0.5s cubic-bezier(0.16, 1, 0.3, 1);
        }}

        .image-card:hover .product-img {{
            transform: scale(1.04);
        }}

        .details-panel {{
            display: flex;
            flex-direction: column;
            gap: 20px;
        }}

        .category-badge {{
            align-self: flex-start;
            display: block;
        }}
        .category-badge span {{
            display: inline;
            background: rgba(255, 106, 0, 0.1);
            border: 1px solid var(--accent-orange);
            color: var(--accent-orange);
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            padding: 6px 14px;
            border-radius: 20px;
            letter-spacing: 0.8px;
            box-decoration-break: clone;
            -webkit-box-decoration-break: clone;
            line-height: 1.2;
        }}

        .product-title {{
            font-size: 28px;
            font-weight: 800;
            color: var(--text-primary);
            line-height: 1.3;
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }}

        @media (min-width: 768px) {{
            .product-title {{
                font-size: 34px;
            }}
        }}

        .cta-card {{
            background: rgba(255, 255, 255, 0.01);
            border: 1px solid var(--border-color);
            border-radius: 20px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 14px;
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            box-shadow: var(--glass-shadow);
        }}

        .btn {{
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 10px;
            padding: 15px 24px;
            border-radius: 14px;
            font-size: 15px;
            font-weight: 700;
            text-decoration: none;
            transition: var(--transition);
            cursor: pointer;
            text-align: center;
            border: none;
            outline: none;
        }}

        .btn-whatsapp {{
            background: linear-gradient(135deg, #25d366 0%, #128c7e 100%);
            color: #fff;
            box-shadow: 0 4px 15px rgba(37, 211, 102, 0.15);
        }}

        .btn-whatsapp:hover {{
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(37, 211, 102, 0.3);
            background: linear-gradient(135deg, #2ee070 0%, #179b8d 100%);
        }}

        .btn-whatsapp svg {{
            width: 20px;
            height: 20px;
            fill: currentColor;
        }}

        .btn-secondary {{
            background: rgba(255, 255, 255, 0.02);
            border: 1px solid rgba(255, 106, 0, 0.3);
            color: #fff;
        }}

        .btn-secondary:hover {{
            background: rgba(255, 106, 0, 0.06);
            border-color: var(--accent-orange);
            transform: translateY(-2px);
            box-shadow: 0 4px 15px rgba(255, 106, 0, 0.1);
        }}

        .business-info {{
            background: var(--bg-card);
            border: 1px solid var(--border-color);
            border-radius: 16px;
            padding: 24px;
            display: grid;
            grid-template-columns: 1fr;
            gap: 20px;
            margin-top: 24px;
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            box-shadow: var(--glass-shadow);
        }}

        .business-info h3 {{
            grid-column: 1 / -1;
            font-size: 15px;
            font-weight: 700;
            color: #fff;
            text-transform: uppercase;
            letter-spacing: 0.8px;
            border-left: 3px solid var(--accent-orange);
            padding-left: 10px;
            margin: 0 0 4px 0;
        }}

        @media (min-width: 768px) {{
            .business-info {{
                grid-template-columns: repeat(3, 1fr);
                gap: 28px;
                margin-top: 32px;
            }}
        }}

        .info-item {{
            display: flex;
            gap: 12px;
            font-size: 13.5px;
            line-height: 1.5;
            color: var(--text-secondary);
            text-align: left;
        }}

        .info-item svg {{
            width: 18px;
            height: 18px;
            fill: var(--accent-orange);
            flex-shrink: 0;
            margin-top: 2px;
        }}

        .info-item strong {{
            color: #fff;
        }}

        .compatibility-card {{
            background: rgba(255, 255, 255, 0.01);
            border: 1px solid var(--border-color);
            border-radius: 16px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            margin-bottom: 8px;
            text-align: left;
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            box-shadow: var(--glass-shadow);
        }}

        .compatibility-card h3 {{
            font-size: 13.5px;
            font-weight: 700;
            color: #fff;
            text-transform: uppercase;
            letter-spacing: 0.8px;
            border-left: 3px solid var(--accent-orange);
            padding-left: 10px;
            margin: 0 0 4px 0;
        }}

        .comp-item {{
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            font-size: 13px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.03);
            padding-bottom: 12px;
            gap: 8px;
        }}

        .comp-item:last-child {{
            border-bottom: none;
            padding-bottom: 0;
        }}

        .comp-label {{
            color: var(--text-secondary);
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.8px;
            flex-shrink: 0;
            width: auto;
        }}

        .comp-tags {{
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            justify-content: flex-start;
        }}

        .tag-capsule {{
            display: inline-flex;
            align-items: center;
            padding: 6px 12px;
            border-radius: 8px;
            font-size: 12.5px;
            font-weight: 600;
            letter-spacing: 0.2px;
            transition: var(--transition);
        }}

        .vehicle-tag {{
            background: rgba(255, 106, 0, 0.04);
            border: 1px solid rgba(255, 106, 0, 0.2);
            color: #ff914d;
        }}

        .vehicle-tag:hover {{
            background: rgba(255, 106, 0, 0.1);
            border-color: rgba(255, 106, 0, 0.4);
            transform: translateY(-1px);
        }}

        .engine-tag {{
            background: rgba(37, 211, 102, 0.04);
            border: 1px solid rgba(37, 211, 102, 0.2);
            color: #4ade80;
        }}

        .engine-tag:hover {{
            background: rgba(37, 211, 102, 0.1);
            border-color: rgba(37, 211, 102, 0.4);
            transform: translateY(-1px);
        }}

        .year-tag {{
            background: rgba(255, 255, 255, 0.02);
            border: 1px solid rgba(255, 255, 255, 0.08);
            color: var(--text-secondary);
        }}

        .year-tag:hover {{
            background: rgba(255, 255, 255, 0.05);
            border-color: rgba(255, 255, 255, 0.15);
            color: #ffffff;
            transform: translateY(-1px);
        }}

        .description-card {{
            position: absolute;
            width: 1px;
            height: 1px;
            padding: 0;
            margin: -1px;
            overflow: hidden;
            clip: rect(0, 0, 0, 0);
            border: 0;
        }}

        .faq-section {{
            background: transparent;
            padding: 0;
            margin-top: 48px;
            margin-bottom: 24px;
            display: flex;
            flex-direction: column;
            gap: 24px;
        }}

        .faq-section h3 {{
            font-size: 18px;
            font-weight: 800;
            color: #fff;
            text-transform: uppercase;
            letter-spacing: 1.5px;
            border-left: 3px solid var(--accent-orange);
            padding-left: 12px;
            margin: 0;
            text-align: left;
        }}

        .faq-grid {{
            display: grid;
            grid-template-columns: 1fr;
            gap: 16px;
        }}

        @media (min-width: 768px) {{
            .faq-grid {{
                grid-template-columns: repeat(3, 1fr);
                gap: 20px;
            }}
        }}

        .faq-item {{
            background: var(--bg-card);
            border: 1px solid var(--border-color);
            border-radius: 16px;
            padding: 20px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            text-align: left;
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            transition: var(--transition);
        }}

        .faq-item:hover {{
            transform: translateY(-2px);
            border-color: rgba(255, 106, 0, 0.2);
            box-shadow: 0 8px 30px rgba(255, 106, 0, 0.05);
        }}

        .faq-question {{
            font-size: 14px;
            font-weight: 700;
            color: #fff;
            margin: 0;
            display: flex;
            align-items: flex-start;
            gap: 8px;
            line-height: 1.4;
        }}

        .faq-question::before {{
            content: "?";
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 18px;
            height: 18px;
            border-radius: 50%;
            background: rgba(255, 106, 0, 0.15);
            color: var(--accent-orange);
            font-size: 11px;
            font-weight: 800;
            flex-shrink: 0;
            margin-top: 1px;
        }}

        .faq-answer {{
            font-size: 13px;
            color: var(--text-secondary);
            line-height: 1.6;
            margin: 0;
        }}

        footer {{
            background: #060608;
            border-top: 1px solid var(--border-color);
            padding: 40px 24px 20px 24px;
            margin-top: auto;
            text-align: left;
        }}

        .footer-content {{
            max-width: 1100px;
            margin: 0 auto;
            display: grid;
            grid-template-columns: 1fr;
            gap: 32px;
            padding-bottom: 30px;
            border-bottom: 1px solid var(--border-color);
        }}

        @media (min-width: 768px) {{
            .footer-content {{
                grid-template-columns: 1.2fr 1fr 1fr;
                gap: 48px;
            }}
        }}

        .footer-col {{
            display: flex;
            flex-direction: column;
            gap: 16px;
        }}

        .footer-title {{
            font-size: 14px;
            font-weight: 700;
            text-transform: uppercase;
            color: #fff;
            letter-spacing: 1px;
            margin: 0;
        }}

        .footer-text {{
            font-size: 13px;
            color: var(--text-secondary);
            line-height: 1.6;
        }}

        .footer-links {{
            list-style: none;
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding: 0;
        }}

        .footer-links a {{
            font-size: 13px;
            color: var(--text-secondary);
            text-decoration: none;
            transition: var(--transition);
        }}

        .footer-links a:hover {{
            color: var(--accent-orange);
            padding-left: 4px;
        }}

        .footer-bottom {{
            max-width: 1100px;
            margin: 20px auto 0 auto;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            font-size: 12px;
            color: var(--text-muted);
            text-align: center;
        }}

        @media (min-width: 768px) {{
            .footer-bottom {{
                flex-direction: row;
                text-align: left;
            }}
        }}

        /* Responsive styling for Header */
        @media (max-width: 768px) {{
            header {{
                padding: 12px 16px;
            }}
            .header-container {{
                flex-direction: column;
                gap: 12px;
                align-items: center;
            }}
            .brand-lockup {{
                flex-direction: column;
                gap: 6px;
                text-align: center;
                align-items: center;
            }}
            .brand-text {{
                align-items: center;
            }}
            body {{
                padding-top: 150px;
            }}
        }}

        /* Cart drawer styles */
        .cart-drawer {{
            position: fixed;
            top: 0;
            right: 0;
            width: 420px;
            height: 100%;
            background: rgba(12, 12, 16, 0.96);
            backdrop-filter: blur(25px);
            -webkit-backdrop-filter: blur(25px);
            border-left: 1px solid var(--border-color);
            box-shadow: -10px 0 30px rgba(0, 0, 0, 0.6);
            z-index: 999;
            transform: translateX(100%);
            transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
            display: flex;
            flex-direction: column;
            overflow-y: auto;
            overflow-x: hidden;
            overscroll-behavior: contain;
            -webkit-overflow-scrolling: touch;
        }}
        .cart-drawer.active {{
            transform: translateX(0);
        }}
        .cart-overlay {{
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.6);
            backdrop-filter: blur(4px);
            -webkit-backdrop-filter: blur(4px);
            z-index: 998;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.3s ease;
        }}
        .cart-overlay.active {{
            opacity: 1;
            pointer-events: auto;
        }}
        .cart-header {{
            position: sticky;
            top: 0;
            z-index: 25;
            flex-shrink: 0;
            background: #0e0e14;
            padding: 20px 24px;
            border-bottom: 1px solid var(--border-color);
            display: flex;
            align-items: center;
            justify-content: space-between;
        }}
        .cart-header h3 {{
            font-size: 16px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 1.5px;
            color: var(--text-primary);
            margin: 0;
        }}
        .cart-close {{
            background: transparent;
            border: none;
            color: var(--text-secondary);
            font-size: 28px;
            cursor: pointer;
            line-height: 1;
            transition: var(--transition);
        }}
        .cart-close:hover {{
            color: var(--accent-orange);
            transform: rotate(90deg);
        }}
        .cart-clear-btn {{
            background: rgba(217, 83, 79, 0.1);
            border: 1px solid rgba(217, 83, 79, 0.3);
            color: #d9534f;
            padding: 4px 10px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            cursor: pointer;
            transition: var(--transition);
            margin-left: auto;
            margin-right: 12px;
        }}
        .cart-clear-btn:hover {{
            background: #d9534f;
            color: #ffffff;
            border-color: transparent;
            box-shadow: 0 0 8px rgba(217, 83, 79, 0.4);
        }}
        .cart-body {{
            flex: 0 0 auto;
            overflow: visible;
            padding: 16px 20px 8px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }}
        .cart-item {{
            display: flex;
            gap: 12px;
            background: rgba(255, 255, 255, 0.02);
            border: 1px solid var(--border-color);
            border-radius: 12px;
            padding: 12px;
            align-items: center;
            position: relative;
            transition: var(--transition);
        }}
        .cart-item:hover {{
            border-color: rgba(255, 106, 0, 0.2);
            background: rgba(255, 255, 255, 0.03);
        }}
        .cart-item-img {{
            width: 60px;
            height: 60px;
            border-radius: 8px;
            object-fit: cover;
            background: #0d0d12;
            border: 1px solid var(--border-color);
        }}
        .cart-item-info {{
            flex-grow: 1;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }}
        .cart-item-title {{
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            color: var(--text-primary);
            line-height: 1.3;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
            text-align: left;
        }}
        .cart-item-category {{
            font-size: 9px;
            font-weight: 600;
            text-transform: uppercase;
            color: var(--accent-orange);
            letter-spacing: 0.5px;
            text-align: left;
        }}
        .cart-item-controls {{
            display: flex;
            align-items: center;
            gap: 8px;
            margin-top: 6px;
        }}
        .cart-qty-btn {{
            width: 24px;
            height: 24px;
            border-radius: 50%;
            border: 1px solid var(--border-color);
            background: rgba(255, 255, 255, 0.03);
            color: var(--text-primary);
            font-size: 14px;
            font-weight: 700;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: var(--transition);
        }}
        .cart-qty-btn:hover {{
            background: var(--accent-orange);
            border-color: transparent;
            color: #ffffff;
        }}
        .cart-item-qty {{
            font-size: 13px;
            font-weight: 700;
            width: 20px;
            text-align: center;
        }}
        .cart-item-remove {{
            background: transparent;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
            padding: 4px;
            transition: var(--transition);
            display: flex;
            align-items: center;
            justify-content: center;
            margin-left: auto;
        }}
        .cart-item-remove:hover {{
            color: #d9534f;
            transform: scale(1.1);
        }}
        .cart-item-remove svg {{
            width: 18px;
            height: 18px;
            fill: currentColor;
        }}
        .cart-footer {{
            flex: 0 0 auto;
            margin-top: auto;
            padding: 10px 20px 24px;
            border-top: none;
            display: flex;
            flex-direction: column;
            gap: 14px;
            background: transparent;
        }}
        .cart-summary {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 14px;
            color: var(--text-secondary);
        }}
        .cart-summary strong {{
            font-size: 18px;
            color: var(--text-primary);
        }}
        .cart-submit-btn {{
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 10px;
            width: 100%;
            padding: 16px;
            border-radius: 16px;
            border: none;
            background: var(--accent-green);
            color: #ffffff;
            font-size: 15px;
            font-weight: 700;
            cursor: pointer;
            transition: var(--transition);
            box-shadow: 0 4px 15px rgba(37, 211, 102, 0.3);
        }}
        .cart-submit-btn:hover {{
            background: var(--accent-green-hover);
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(37, 211, 102, 0.4);
        }}
        .cart-empty {{
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 100%;
            text-align: center;
            gap: 12px;
            color: var(--text-muted);
            padding: 40px 20px;
        }}
        .fab-whatsapp {{
            position: fixed;
            bottom: 24px;
            right: 24px;
            height: 56px;
            border-radius: 28px;
            background: var(--accent-green);
            color: #ffffff;
            display: flex;
            align-items: center;
            justify-content: flex-start;
            box-shadow: 0 6px 20px rgba(37, 211, 102, 0.4);
            cursor: pointer;
            z-index: 90;
            transition: max-width 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275), padding 0.4s ease, background-color 0.3s ease, transform 0.3s ease, box-shadow 0.3s ease;
            text-decoration: none;
            max-width: 56px;
            padding: 0 14px;
            box-sizing: border-box;
            overflow: visible;
            white-space: nowrap;
        }}
        .fab-whatsapp:hover {{
            background: var(--accent-green-hover);
            transform: scale(1.05) translateY(-3px);
            box-shadow: 0 8px 25px rgba(37, 211, 102, 0.5);
        }}
        .fab-whatsapp svg {{
            width: 28px;
            height: 28px;
            fill: #ffffff;
            flex-shrink: 0;
        }}
        .fab-whatsapp-text {{
            margin-left: 8px;
            font-size: 13px;
            font-weight: 700;
            opacity: 0;
            pointer-events: none;
            overflow: hidden;
            transition: opacity 0.2s ease;
            display: inline-block;
            vertical-align: middle;
        }}
        .fab-whatsapp.expanded {{
            max-width: 280px;
            padding: 0 20px;
        }}
        .fab-whatsapp.expanded .fab-whatsapp-text {{
            opacity: 1;
            pointer-events: auto;
            transition: opacity 0.3s ease 0.1s;
        }}
        @media (max-width: 768px) {{
            .fab-whatsapp.expanded {{
                max-width: 56px;
                padding: 0 14px;
            }}
            .fab-whatsapp.expanded .fab-whatsapp-text {{
                display: none !important;
                opacity: 0 !important;
            }}
        }}
        .fab-cart-badge {{
            position: absolute;
            top: -4px;
            right: -4px;
            background: var(--accent-orange);
            color: #ffffff;
            font-size: 11px;
            font-weight: 800;
            width: 22px;
            height: 22px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            border: 2px solid var(--bg-primary);
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
            transform: scale(0);
            transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
        }}
        .fab-cart-badge.active {{
            transform: scale(1);
        }}
        .btn-back-catalog {{
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            margin-top: 12px;
            color: var(--text-secondary);
            text-decoration: none;
            font-size: 13.5px;
            font-weight: 600;
            transition: var(--transition);
        }}

        .btn-back-catalog::before {{
            content: "←";
            transition: transform 0.3s ease;
        }}

        .btn-back-catalog:hover {{
            color: var(--accent-orange) !important;
        }}

        .btn-back-catalog:hover::before {{
            transform: translateX(-4px);
        }}
        @media (max-width: 768px) {{
            .cart-drawer {{
                width: 100%;
                height: 88vh;
                max-height: 88dvh;
                top: auto;
                bottom: 0;
                border-left: none;
                border-top: 1px solid var(--border-color);
                border-radius: 20px 20px 0 0;
                transform: translateY(100%);
            }}
            .cart-drawer.active {{
                transform: translateY(0);
            }}
        }}

        /* Repuestos Relacionados */
        .related-section {{
            margin-top: 40px;
            padding-top: 30px;
            border-top: 1px solid var(--border-color);
        }}
        .related-section h3 {{
            font-size: 20px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 1px;
            margin-bottom: 24px;
            color: #ffffff;
        }}
        .related-grid {{
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 20px;
        }}
        .related-card {{
            background: var(--bg-card);
            border: 1px solid var(--border-color);
            border-radius: 12px;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            transition: var(--transition);
            text-decoration: none;
            color: inherit;
        }}
        .related-card:hover {{
            transform: translateY(-4px);
            border-color: var(--accent-orange);
            box-shadow: 0 8px 25px rgba(255, 106, 0, 0.1);
        }}
        .related-img-wrapper {{
            position: relative;
            width: 100%;
            padding-top: 85%;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
        }}
        .related-img {{
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            object-fit: contain;
            padding: 8px;
            box-sizing: border-box;
            transition: var(--transition);
        }}
        .related-card:hover .related-img {{
            transform: scale(1.03);
        }}
        .related-content {{
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            flex-grow: 1;
        }}
        .related-title {{
            font-size: 14px;
            font-weight: 700;
            color: var(--text-primary);
            line-height: 1.4;
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
            text-overflow: ellipsis;
            height: 38px;
        }}
        .related-oem {{
            font-family: monospace;
            font-size: 11px;
            color: var(--text-secondary);
            background: rgba(255, 106, 0, 0.05);
            padding: 2px 8px;
            border-radius: 4px;
            border: 1px solid rgba(255, 106, 0, 0.15);
            align-self: flex-start;
        }}
        .related-footer {{
            margin-top: auto;
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 12px;
            font-weight: 600;
            color: var(--accent-orange);
            padding-top: 8px;
        }}
        @media (max-width: 1024px) {{
            .related-grid {{
                grid-template-columns: repeat(3, 1fr);
                gap: 16px;
            }}
        }}
        @media (max-width: 768px) {{
            .related-grid {{
                grid-template-columns: repeat(2, 1fr);
                gap: 12px;
            }}
            .related-content {{
                padding: 10px;
            }}
            .related-title {{
                font-size: 11.5px;
                height: 32px;
            }}
            .related-oem {{
                font-size: 9px;
                padding: 1px 4px;
            }}
            .related-footer {{
                font-size: 10.5px;
            }}
            .related-content .category-badge span {{
                font-size: 8.5px !important;
                padding: 2px 6px !important;
                line-height: 1.1;
            }}
        }}
{pp_css}
    </style>
</head>
<body>
    <header>
        <div class="header-container">
            <a href="/" class="brand-lockup">
                <img src="../assets/logo{logo_ext}" alt="Logo de TODO PARTES HORIZONTE" class="logo-image" onerror="this.onerror=null; this.src='../assets/logo.png';">
                <div class="brand-text">
                    <div class="logo-title">TODO PARTES <span>HORIZONTE</span></div>
                    <div class="logo-subtitle">Repuestos Isuzu en Caracas</div>
                </div>
            </a>
            <div class="social-links">
                <a href="{instagram_url}" class="social-btn instagram" target="_blank" rel="noopener noreferrer" title="Síguenos en Instagram" onclick="if(typeof trackEvent==='function')trackEvent('clic_redes_sociales',{{red_social:'instagram',origen:'ficha_seo'}})">
                    <svg viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.051.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>
                </a>
                <a href="{facebook_url}" class="social-btn facebook" target="_blank" rel="noopener noreferrer" title="Síguenos en Facebook" onclick="if(typeof trackEvent==='function')trackEvent('clic_redes_sociales',{{red_social:'facebook',origen:'ficha_seo'}})">
                    <svg viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>
                </a>
                <a href="{maps_url}" class="social-btn maps" target="_blank" rel="noopener noreferrer" title="Ubicación en Google Maps" onclick="if(typeof trackEvent==='function')trackEvent('clic_ver_mapa',{{origen:'ficha_seo'}})">
                    <svg viewBox="0 0 24 24"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
                </a>
                <a href="{reviews_url}" class="social-btn reviews" target="_blank" rel="noopener noreferrer" title="Nuestras Calificaciones en Google" onclick="if(typeof trackEvent==='function')trackEvent('clic_ver_resenas',{{origen:'ficha_seo'}})">
                    <svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
                </a>
            </div>
        </div>
    </header>

    <main class="pp-container">
        <nav aria-label="Breadcrumb">
            <ul class="breadcrumbs">
                <li><a href="/">Inicio</a></li>
                <li><a href="/?categoria={category_slug}" rel="nofollow">{category}</a></li>
                <li>{description}</li>
            </ul>
        </nav>

        <section class="pp-card" aria-label="Detalle del repuesto">
            <div class="pp-media">
                {status_badge_html}
                <div class="pp-stage">
                    <img src="..{image_path}" alt="{image_alt}" class="pp-img" onerror="if(!this.dataset.retried){{this.dataset.retried='1';this.src=this.src.split('?')[0]+'?v='+Date.now();}}">
                </div>
                <div class="pp-trust">
                    <span><svg viewBox="0 0 24 24"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>Tienda en Caracas</span>
                    <span><svg viewBox="0 0 24 24"><path d="M20 8h-3V4H3c-1.1 0-2 .9-2 2v11h2c0 1.66 1.34 3 3 3s3-1.34 3-3h6c0 1.66 1.34 3 3 3s3-1.34 3-3h2v-5l-3-4zM6 18.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm13.5-9l1.96 2.5H17V9.5h2.5zm-1.5 9c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg>Envíos Nacionales</span>
                </div>
            </div>

            <div class="pp-info">
                <div class="pp-meta">
                    <span class="pp-cat">{category}</span>
                    <button type="button" class="pp-share" id="ppShareBtn" title="Copiar enlace para compartir"><svg viewBox="0 0 24 24"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg><span>Compartir</span></button>
                </div>
                <h1 class="pp-title">{h1_title}</h1>
                <div class="pp-rating">
                    <span class="pp-stars" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><svg viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg></span>
                    <strong>4.7</strong>
                    <span>|</span>
                    <a href="{reviews_url}" target="_blank" rel="noopener noreferrer" onclick="if(typeof trackEvent==='function')trackEvent('clic_ver_resenas',{{origen:'ficha_seo'}})">138 valoraciones en Google</a>
                </div>
                {oem_html}
                {price_box_html}
                {specs_pills_html}
                <div id="ppDeliveryMount"></div>
                <div class="pp-actions">
                    <a href="https://wa.me/{whatsapp_number}?text={wa_consult_msg}" class="pp-btn pp-btn-wa" target="_blank" rel="noopener noreferrer">
                        <svg viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                        <span>{wa_cta_label}</span>
                    </a>
                    <button type="button" class="pp-btn pp-btn-add" id="btnAddProduct" aria-label="Añadir a la lista de pedido" data-pid="{id}" data-pdesc="{description}" data-pcat="{category}" data-pimg=".{image_path}" data-pvar="{single_variant_json}" onclick="var d=this.dataset,v=null;try{{v=d.pvar?JSON.parse(d.pvar):null}}catch(e){{}};addToCart(d.pid,d.pdesc,d.pcat,d.pimg,v)">
                        <svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
                        <span class="pp-btn-label"><span class="pp-lbl-desk">Añadir a Lista</span><span class="pp-lbl-mob">Lista</span></span>
                    </button>
                </div>
                <div class="pp-policies-micro">
                    <strong>Pagos:</strong> Pago Móvil · Transferencia Bancaria · Efectivo · Precios en Bs. al día<br>
                    <strong>Envíos:</strong> Zoom, Tealca, MRW y Domesa (cobro en destino) · <a href="/politicas">Políticas de devolución y garantías</a>
                </div>
            </div>
        </section>

        {compat_chips_html}

        {description_card}

        <div class="pp-strip">
            <div class="pp-strip-item">
                <svg viewBox="0 0 24 24"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
                <div><strong>Ubicación y Horario</strong><span>Av. Principal de Boleíta Sur, Caracas.<br>Lun–Vie 9:00 AM–5:00 PM · Sáb 9:00 AM–1:00 PM</span></div>
            </div>
            <div class="pp-strip-item">
                <svg viewBox="0 0 24 24"><path d="M20 4H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z"/></svg>
                <div><strong>Pagos y Envíos</strong><span>Pago Móvil, Transferencia Bancaria y Efectivo. Precios en Bs. al día. Envíos cobro en destino (Zoom, Tealca, MRW, Domesa).</span></div>
            </div>
            <div class="pp-strip-item">
                <svg viewBox="0 0 24 24"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"/></svg>
                <div><strong>Políticas y Garantías</strong><span>Cambios hasta 10 días hábiles sin uso y en su empaque original. <a href="/politicas" style="color:var(--accent-orange);text-decoration:none;font-weight:600;">Ver políticas</a></span></div>
            </div>
        </div>

        <!-- PREGUNTAS FRECUENTES -->
        <section class="pp-section pp-faq">
            <h2 class="pp-h2">Preguntas frecuentes</h2>
            <details>
                <summary>¿Qué métodos de pago aceptan y el precio en Bs. está actualizado?<svg viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></summary>
                <p>Aceptamos exclusivamente <strong>Pago Móvil</strong>, <strong>Transferencia Bancaria</strong> y <strong>Efectivo</strong>. Nuestros precios en Bolívares (Bs.) están actualizados al día.</p>
            </details>
            <details>
                <summary>¿Dónde puedo retirar la pieza o cómo realizan los envíos nacionales?<svg viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></summary>
                <p>Puedes retirar personalmente en nuestra tienda física en Boleíta Sur, Caracas, o solicitar envío nacional <strong>cobro en destino</strong> mediante <strong>Zoom, Tealca, MRW o Domesa</strong>. Las tarifas y tiempos de entrega dependen directamente de las condiciones de la empresa de encomiendas elegida.</p>
            </details>
            <details>
                <summary>¿Cuáles son las políticas de devolución y garantías?<svg viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></summary>
                <p>Tienes un máximo de <strong>10 días hábiles</strong> para cambios de piezas totalmente nuevas, sin marcas de instalación y con su empaque original intacto (aplica cambio de mercancía o nota de crédito, sin reembolsos en dinero; las piezas eléctricas no tienen cambio). Toda garantía por defecto de fábrica requiere revisión del proveedor e informe técnico detallado del taller o mecánico. <a href="/politicas" style="color:var(--accent-orange);text-decoration:none;font-weight:600;">Leer políticas completas →</a></p>
            </details>
            <details>
                <summary>¿Cómo confirmo compatibilidad del repuesto {description} con mi Isuzu?<svg viewBox="0 0 24 24"><path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></summary>
                <p>Presiona <strong>Pedir por WhatsApp</strong> para validar compatibilidad por año, motor, medida o código OEM junto a nuestros especialistas en Caracas.</p>
            </details>
        </section>

        <!-- PRODUCTOS RELACIONADOS -->
        <div class="related-section">
            <h3>Repuestos Relacionados</h3>
            <div class="related-grid">
                {related_products}
            </div>
        </div>
    </main>

    <footer>
        <div class="footer-content">
            <div class="footer-col">
                <h4 class="footer-title">TODO PARTES HORIZONTE</h4>
                <p class="footer-text">Somos una tienda de repuestos encargada de vender autopartes de alta calidad para vehículos Chevrolet e Isuzu (Caribe, Trooper, Rodeo, Luv y Luv D-Max) con más de 30 años de trayectoria en Caracas. Brindamos asesoría técnica calificada para asegurar el repuesto correcto para tu vehículo.</p>
            </div>
            <div class="footer-col">
                <h4 class="footer-title">Enlaces Rápidos</h4>
                <ul class="footer-links">
                    <li><a href="/">Catálogo Principal</a></li>
                    <li><a href="/?categoria={category_slug}" rel="nofollow">Categoría: {category}</a></li>
                    <li><a href="/politicas">Políticas de Devolución y Garantías</a></li>
                    <li><a href="/informacion">Ubicación y Contacto</a></li>
                    <li><a href="https://wa.me/{whatsapp_number}" target="_blank" rel="noopener noreferrer" onclick="if(typeof trackEvent==='function')trackEvent('contacto_whatsapp',{{origen:'seo_footer'}})">Asistencia Técnica</a></li>
                </ul>
            </div>
            <div class="footer-col">
                <h4 class="footer-title">Nuestra Oficina</h4>
                <p class="footer-text" style="display: flex; flex-direction: column; gap: 8px;">
                    <span><svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: var(--accent-orange); display: inline-block; vertical-align: middle; margin-right: 6px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>Boleíta Sur, Caracas</span>
                    <span><svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: var(--accent-orange); display: inline-block; vertical-align: middle; margin-right: 6px;"><path d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>Teléfono / WhatsApp: +{whatsapp_number}</span>
                    <span><svg viewBox="0 0 24 24" style="width: 14px; height: 14px; fill: var(--accent-orange); display: inline-block; vertical-align: middle; margin-right: 6px;"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>RIF: J-50180765-5</span>
                </p>
            </div>
        </div>
        <div class="pp-footer-bottom"><p>RIF: J-50180765-5 · Especialistas Isuzu</p></div>
    </footer>
    {pp_js}
</body>
</html>"""

    # Limpieza diferencial de páginas verdaderamente huérfanas en /p/ (nunca borrar todo de golpe)
    if os.path.exists(P_DIR) and len(products) > 0:
        valid_html_filenames = set()
        for p in products:
            p_id = escape_html(p.get('id', ''))
            p_slug = escape_html(p.get('slug', ''))
            if p_slug:
                valid_html_filenames.add(f"{p_slug}.html")
            elif p_id:
                s_name = p_id.replace(' ', '%20') + '.html'
                if '%' not in s_name and ' ' in p_id:
                    s_name = p_id.replace(' ', '_') + '.html'
                valid_html_filenames.add(s_name)
                
        orphan_count = 0
        for filename in os.listdir(P_DIR):
            if filename.endswith('.html') and filename not in valid_html_filenames:
                try:
                    os.remove(os.path.join(P_DIR, filename))
                    orphan_count += 1
                except Exception:
                    pass
        if orphan_count > 0:
            print(f"[INFO] Se eliminaron {orphan_count} páginas huérfanas en /p/")

    db_config, db_products = load_db_config_and_prices(products)
    canonical_map = build_canonical_slug_map(products)
    desc_counts = {}
    for _p in products:
        _dk = (_p.get('description') or '').strip().upper()
        desc_counts[_dk] = desc_counts.get(_dk, 0) + 1

    for product in products:
        p_id = escape_html(product.get('id', ''))
        p_slug = escape_html(product.get('slug', ''))
        
        # Usar el slug para el nombre del archivo si existe, sino fallback al ID
        if p_slug:
            safe_filename = f"{p_slug}.html"
        else:
            safe_filename = p_id.replace(' ', '%20') + '.html'
            if '%' not in safe_filename and ' ' in p_id:
                safe_filename = p_id.replace(' ', '_') + '.html' # Fallback
        desc = to_title_case(escape_html(product.get('description', 'Repuesto')))
        url_desc = desc.replace(' ', '%20')
        cat = escape_html(product.get('category', 'Repuestos'))
        img_path = escape_html(product.get('image_path', ''))
        
        # Clean image path so it is relative from /p/ (image path in js is ./assets/...)
        img_path = img_path.replace('./assets', '/assets')
        cat_slug = re.sub(r'[^a-z0-9]+', '-', cat.lower()).strip('-')
        
        import urllib.parse
        filename = img_path.split('/')[-1]
        image_url_seo = f"{base_url.rstrip('/')}/assets/{urllib.parse.quote(filename)}"
        
        # OEM para SEO (extraer aquí para uso en títulos y metas)
        p_oem_raw = product.get('oem', '').strip()
        
        # Procesar múltiples códigos OEM si están separados por '/' o ','
        oem_list_raw = []
        if p_oem_raw:
            oem_list_raw = [part.strip() for part in re.split(r'[/,]', p_oem_raw) if part.strip()]
            
        # Para el buscador y SEO de Google es mejor indexar sin guiones
        oem_list_seo = [part.replace('-', '').replace(' ', '') for part in oem_list_raw]
        
        # Usar únicamente el primer código OEM (el principal) para los límites rígidos de Título y Meta Descripción
        p_oem_seo_main = oem_list_seo[0] if oem_list_seo else ""
        
        # Consultar variantes del repuesto para calcular precios en Bs. y verificar stock
        variant_prices_bs = []
        medidas = []
        has_stock = False

        direct_variants = product.get('variants', [])
        if direct_variants:
            for v in direct_variants:
                p_usd = float(v.get('precio_usd') or v.get('precio_venta_usd') or 0.0)
                stock_val = v.get('stock') if v.get('stock') is not None else v.get('existencia')
                v_stock = float(stock_val) if stock_val is not None else 0.0
                if v_stock > 0:
                    has_stock = True
                    if p_usd > 0:
                        variant_prices_bs.append(calculate_price_bs(p_usd, db_config, tc=data_tc))
                m = v.get('medida')
                if m and str(m).strip():
                    medidas.append(str(m).strip())
        else:
            linked_ids = product.get('linked_ids', [])
            for lid in linked_ids:
                lid_key = int(lid) if str(lid).isdigit() else lid
                db_vars = db_products.get(lid_key, [])
                for db_var in db_vars:
                    existencia = float(db_var.get('existencia') or 0.0)
                    precio_usd = float(db_var.get('precio_venta_usd') or 0.0)
                    if existencia > 0:
                        has_stock = True
                        if precio_usd > 0:
                            variant_prices_bs.append(calculate_price_bs(precio_usd, db_config, tc=data_tc))
                    medida = db_var.get('medida_variante')
                    if medida and str(medida).strip():
                        medidas.append(str(medida).strip())
                        
        total_stock = product.get('total_stock')
        cat_lower = (product.get('category') or product.get('categoria') or '').lower()
        desc_lower_check = (product.get('description') or product.get('descripcion') or '').lower()
        is_promo_kit = (
            'kit de motor' in cat_lower or
            'tren delantero' in cat_lower or
            (
                not direct_variants and not product.get('linked_ids') and
                ('kit' in cat_lower or 'combo' in cat_lower or 'kit' in desc_lower_check or 'tren delantero' in desc_lower_check)
            )
        )
        is_out_of_stock = False if is_promo_kit else bool(product.get('is_out_of_stock') or not has_stock or (total_stock is not None and total_stock <= 0) or len(variant_prices_bs) == 0)
        max_price_bs = max(variant_prices_bs) if variant_prices_bs else 0.0
        price_bs_str = f"{max_price_bs:.2f}"
        availability_str = "https://schema.org/InStock" if (not is_out_of_stock or is_promo_kit) else "https://schema.org/OutOfStock"

        if is_promo_kit:
            wa_cta_label = "Armar Combo por WhatsApp"
            price_box_html = (
                '<div class="pp-price"><div class="pp-price-row">'
                '<span class="pp-amount combo">Combo Armable</span></div>'
                '<div class="pp-stock" style="color: #ff8a3d;"><svg viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>'
                '<span>Kit promocional configurable a tu medida</span></div></div>'
            )
            wa_consult_msg = urllib.parse.quote(f"¡Hola! Me gustaría armar el combo: *{desc}*. ¿Cuáles repuestos incluye y qué opciones tienen disponibles?\nEnlace: {base_url}p/{safe_filename.replace('.html', '')}")
        elif is_out_of_stock:
            wa_cta_label = "Consultar por WhatsApp"
            price_box_html = '<div class="pp-price"><div class="pp-price-row"><span class="pp-amount out">Agotado</span></div></div>'
            wa_consult_msg = urllib.parse.quote(f"¡Hola! Me interesa consultar por el repuesto: *{desc}*. Veo que figura agotado en su página web, ¿tienen fecha estimada de llegada o algún equivalente?\nEnlace: {base_url}p/{safe_filename.replace('.html', '')}")
        else:
            formatted_price = format_bs(max_price_bs)
            price_label = "Precio en Bolívares" if len(variant_prices_bs) <= 1 else "Precio desde (en Bolívares)"
            price_display = formatted_price if formatted_price else "Consultar"
            _prices_differ = len(set(variant_prices_bs)) > 1
            if _prices_differ:
                formatted_price = format_bs(min(variant_prices_bs))
                price_display = formatted_price if formatted_price else "Consultar"
            _from_lbl = '<span class="pp-from">Desde</span>' if _prices_differ else ''
            _amount_txt = formatted_price.replace('Bs. ', '', 1) if formatted_price else ''
            if _amount_txt:
                wa_cta_label = "Pedir por WhatsApp"
                price_box_html = (
                    '<div class="pp-price"><div class="pp-price-row">' + _from_lbl
                    + '<span class="pp-cur">Bs.</span><span class="pp-amount">' + _amount_txt + '</span></div>'
                    + '<div class="pp-stock"><svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>'
                    + '<span>Disponible en tienda física (Boleíta Sur)</span></div></div>'
                )
                wa_consult_msg = urllib.parse.quote(f"¡Hola! Quiero pedir el repuesto: *{desc}*. Precio: {price_display}. ¿Me confirman disponibilidad?\nEnlace: {base_url}p/{safe_filename.replace('.html', '')}")
            else:
                wa_cta_label = "Consultar por WhatsApp"
                price_box_html = '<div class="pp-price"><div class="pp-price-row"><span class="pp-amount">Consultar</span></div></div>'
                wa_consult_msg = urllib.parse.quote(f"¡Hola! Me interesa consultar por el repuesto: *{desc}*. ¿Tienen disponibilidad y precio?\nEnlace: {base_url}p/{safe_filename.replace('.html', '')}")
        
        # Construcción de textos optimizados para SEO locales y códigos OEM
        # --- TÍTULO LOCAL + OEM (Target: <= 60 chars) ---
        title_candidates = []
        if p_oem_seo_main:
            title_candidates.append(f"{desc} {p_oem_seo_main} | Repuestos Caracas")
            title_candidates.append(f"{desc} {p_oem_seo_main} | Repuestos")
            title_candidates.append(f"{desc} {p_oem_seo_main}")
        else:
            title_candidates.append(f"{desc} | Repuestos Caracas")
            title_candidates.append(f"{desc} | Repuestos")
            title_candidates.append(desc)
        
        title_description = None
        for candidate in title_candidates:
            if len(candidate) <= 60:
                title_description = candidate
                break
        
        # Si todos los candidatos exceden 60 chars y hay OEM, truncamos la descripción para forzar el OEM
        if title_description is None:
            if p_oem_seo_main:
                max_desc_len = 60 - len(p_oem_seo_main) - 4  # 4 chars para " ... "
                if max_desc_len > 10:
                    desc_truncated = desc[:max_desc_len].strip() + "..."
                    title_description = f"{desc_truncated} {p_oem_seo_main}"
                else:
                    title_description = f"{desc[:56]}..."
            else:
                title_description = desc[:57] + "..."
                
        if len(title_description) < 30:
            extras = [" | Todo Partes Horizonte", " | Todo Partes", " | TPH"]
            for extra in extras:
                if len(title_description) + len(extra) <= 60:
                    title_description += extra
                    break
        
        # --- META DESCRIPCIÓN DINÁMICA CON OEM (Target: 120-158 chars) ---
        oem_meta_part = f" Código OEM: {p_oem_seo_main}." if p_oem_seo_main else ""
        if p_oem_seo_main:
            # Longitud estática de la plantilla: 74 caracteres
            max_desc_len = 158 - 74 - len(p_oem_seo_main)
            if len(desc) > max_desc_len:
                desc_limite = desc[:max_desc_len - 3].strip() + "..."
            else:
                desc_limite = desc
            
            meta_description = f"Compra {desc_limite}. Código OEM: {p_oem_seo_main}. Repuestos originales en Caracas. Envíos nacionales."
        else:
            # Longitud estática de la plantilla: 60 caracteres
            max_desc_len = 158 - 60
            if len(desc) > max_desc_len:
                desc_limite = desc[:max_desc_len - 3].strip() + "..."
            else:
                desc_limite = desc
            
            meta_description = f"Compra {desc_limite}. Repuestos originales en Caracas. Envíos nacionales."
            
        schema_description = f"Compra {desc_limite} original en Caracas.{oem_meta_part} Repuestos con envíos nacionales."
        
        fillers = [
            " Especialistas en autopartes de alta calidad.",
            " Contamos con tienda física y entregas personales.",
            " Consulta disponibilidad y precio vía WhatsApp.",
            " Atención personalizada para tu vehículo."
        ]
        for filler in fillers:
            if len(meta_description) < 120 and len(meta_description) + len(filler) <= 158:
                meta_description += filler
        
        if len(meta_description) > 158:
            meta_description = meta_description[:155] + "..."
            
        image_alt = f"Fotografía de repuesto {desc} original - Todo Partes Horizonte"
        
        compat = extract_compatibility(desc)
        
        # Inteligencia de Marca para SEO
        desc_lower = desc.lower()
        brands = []
        if 'caribe' in desc_lower or 'trooper' in desc_lower or 'rodeo' in desc_lower or 'isuzu' in desc_lower:
            brands.append("Isuzu")
        if 'luv' in desc_lower or 'd-max' in desc_lower or 'chevrolet' in desc_lower:
            brands.append("Chevrolet")
            
        brand_schema_name = " / ".join(brands) if brands else "Original"
        brand_name = " y ".join(brands) if brands else ""
        brand_title = f" para {brand_name}" if brands else ""

        # Construir JSON-LD schema_compatibility_json dinámicamente
        schema_vehicles = []
        for v in compat["vehicles_list"]:
            vehicle_props = [
                f'        "@type": "Vehicle"',
                f'        "name": "{v}"'
            ]
            if compat["engines"]:
                vehicle_props.append(f'        "vehicleEngine": {{\n          "@type": "EngineSpecification",\n          "name": "{compat["engines"]}"\n        }}')
            if compat["years"]:
                vehicle_props.append(f'        "modelDate": "{compat["years"]}"')
                
            schema_vehicles.append(f'{{\n' + ',\n'.join(vehicle_props) + '\n      }')
            
        schema_compatibility_json = '"isAccessoryOrSparePartFor": [\n      ' + ',\n      '.join(schema_vehicles) + '\n    ],'
        
        # Construir Ficha de Compatibilidad HTML dinámicamente
        compat_rows = []
        if compat["vehicles_list"]:
            vehicle_tags = "".join([f'<span class="tag-capsule vehicle-tag">{v}</span>' for v in compat["vehicles_list"]])
            compat_rows.append(f"""                    <div class="comp-item">
                        <span class="comp-label">Vehículo:</span>
                        <div class="comp-tags">{vehicle_tags}</div>
                    </div>""")
        if compat["engines"]:
            compat_rows.append(f"""                    <div class="comp-item">
                        <span class="comp-label">Motor:</span>
                        <span class="tag-capsule engine-tag">{compat["engines"]}</span>
                    </div>""")
        if compat["years"]:
            compat_rows.append(f"""                    <div class="comp-item">
                        <span class="comp-label">Año:</span>
                        <span class="tag-capsule year-tag">{compat["years"]}</span>
                    </div>""")
                    
        compatibility_card_html = f"""<div class="compatibility-card">
                    <h3>Compatibilidad Garantizada</h3>
                    {"\n".join(compat_rows)}
                </div>"""
                
        # Construir Ficha Técnica HTML de Medidas / Variantes
        specs_card_html = ""
        unique_medidas = []
        for m in medidas:
            if m not in unique_medidas:
                unique_medidas.append(m)
                
        if unique_medidas:
            medida_val = escape_html(" / ".join(unique_medidas))
            specs_card_html = f"""<div class="compatibility-card">
                    <h3>Especificaciones Técnicas</h3>
                    <div class="comp-item">
                        <span class="comp-label">Medidas / Variantes:</span>
                        <span class="tag-capsule year-tag" style="color: #fff; background: rgba(255,255,255,0.04);">{medida_val}</span>
                    </div>
                </div>"""
                
        # Generar párrafo de descripción semántico para SEO y motores de IA sin marcas
        desc_paragraph = f"El repuesto <strong>{desc}</strong> está diseñado y fabricado bajo los estándares de rendimiento y acople original para asegurar la durabilidad y correcto funcionamiento de tu vehículo. Esta pieza pertenece a la categoría de <strong>{cat}</strong>."
        if p_oem_raw:
            desc_paragraph += f" Número de parte OEM: <strong>{escape_html(p_oem_raw)}</strong>."
        if unique_medidas:
            desc_paragraph += f" Presenta especificaciones técnicas de: <strong>{escape_html(' / '.join(unique_medidas))}</strong>."
        desc_paragraph += " Puedes retirar este producto personalmente en nuestra sede física ubicada en Boleíta Sur, Caracas, o solicitar un envío nacional a través de agencias de encomienda confiables como Zoom, Tealca, MRW o Domesa con cobro en destino."
        
        desc_paragraph_clean = desc_paragraph.replace('<strong>', '').replace('</strong>', '')
        
        description_card_html = f"""<section class="pp-section pp-desc"><h2 class="pp-h2">Descripción del producto</h2><p>{desc_paragraph}</p></section>"""
        
        p_oem = escape_html(p_oem_raw)
        oem_parts = []
        for _part in (p_oem.split('/') if p_oem else []):
            _part = _part.strip()
            if _part and _part not in oem_parts:
                oem_parts.append(_part)
        if oem_parts:
            _copy_svg = '<svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>'
            _chips = "".join(
                f'<button type="button" class="pp-chip" data-oem="{part}" title="Clic para copiar código OEM">{part}{_copy_svg}</button>'
                for part in oem_parts[:1]
            )
            oem_html = f'<div class="pp-oem"><span class="pp-label">OEM</span><div class="pp-chips">{_chips}</div></div>'
        else:
            oem_html = ''

        import json
        if len(oem_list_seo) > 1:
            mpn_code = json.dumps(oem_list_seo)
        else:
            mpn_code = f'"{oem_list_seo[0]}"' if oem_list_seo else f'"{p_id}"'
 
        # Calcular SKU optimizado para SEO (primer OEM limpio o fallback al slug)
        sku_code = oem_list_seo[0] if oem_list_seo else (p_slug if p_slug else p_id)

        # Seleccionar reseña adecuada
        desc_upper = desc.upper()
        try:
            seed_val = int(product.get('id', '0'))
        except:
            seed_val = hash(str(product.get('id', '')))
            
        if "CARIBE" in desc_upper:
            selected_review = GOOGLE_REVIEWS[1]
        elif "D-MAX" in desc_upper or "DMAX" in desc_upper:
            selected_review = GOOGLE_REVIEWS[0] if seed_val % 2 == 0 else GOOGLE_REVIEWS[3]
        else:
            selected_review = GOOGLE_REVIEWS[seed_val % len(GOOGLE_REVIEWS)]
            
        review_author = selected_review["author"].replace('"', '\\"')
        review_body = selected_review["body"].replace('"', '\\"')

        if is_promo_kit:
            status_badge_html = '<span class="pp-badge combo"><i></i>Combo Armable</span>'
        elif is_out_of_stock:
            status_badge_html = '<span class="pp-badge out"><i></i>Agotado</span>'
        else:
            status_badge_html = '<span class="pp-badge"><i></i>En stock</span>'

        specs_pills_html = ""
        pp_variants_payload = []
        if direct_variants:
            for v in direct_variants:
                p_usd = float(v.get('precio_usd') or v.get('precio_venta_usd') or 0.0)
                s_val = v.get('stock') if v.get('stock') is not None else v.get('existencia')
                v_stk = int(float(s_val)) if s_val is not None else 0
                v_pbs = calculate_price_bs(p_usd, db_config, tc=data_tc) if (p_usd > 0 and v_stk > 0) else 0.0
                pp_variants_payload.append({
                    "brand": str(v.get('brand') or v.get('marca') or 'Estándar').strip(),
                    "medida": str(v.get('medida') or '').strip(),
                    "lado": str(v.get('lado') or '').strip(),
                    "tipo": str(v.get('tipo') or '').strip(),
                    "stock": v_stk,
                    "price_bs": v_pbs,
                    "price_fmt": format_bs(v_pbs) if v_pbs > 0 else "Consultar"
                })
        variants_json_attr = escape_html(json.dumps(pp_variants_payload, ensure_ascii=False)) if len(pp_variants_payload) > 1 else ""
        avail_for_cart = [v for v in pp_variants_payload if v.get("stock", 0) > 0 and v.get("price_bs", 0) > 0]
        if len(avail_for_cart) == 1:
            _sv_obj = {k: avail_for_cart[0][k] for k in ("brand", "medida", "lado", "tipo", "price_bs") if avail_for_cart[0].get(k)}
            single_variant_json_attr = escape_html(json.dumps(_sv_obj, ensure_ascii=False))
        elif not avail_for_cart and max_price_bs > 0 and not is_out_of_stock:
            single_variant_json_attr = escape_html(json.dumps({"price_bs": max_price_bs}, ensure_ascii=False))
        else:
            single_variant_json_attr = ""
        if unique_medidas:
            _pills = "".join(f'<span class="pp-pill">{escape_html(m)}</span>' for m in sorted(unique_medidas, key=pp_medida_key))
            specs_pills_html = f'<div id="ppVariantsMount" data-variants="{variants_json_attr}"><div class="pp-specs"><span class="pp-label">Medidas disponibles</span><div class="pp-pills">{_pills}</div></div></div>'
        elif variants_json_attr:
            specs_pills_html = f'<div id="ppVariantsMount" data-variants="{variants_json_attr}"></div>'

        _compat_rows = []
        if compat["vehicles_list"]:
            _tags = "".join(f'<span class="pp-tag">{v}</span>' for v in compat["vehicles_list"])
            _compat_rows.append(f'<div class="pp-kv"><span class="pp-label">Vehículo</span><div class="pp-tags">{_tags}</div></div>')
        if compat["engines"]:
            _compat_rows.append(f'<div class="pp-kv"><span class="pp-label">Motor</span><div class="pp-tags"><span class="pp-tag eng">{compat["engines"]}</span></div></div>')
        if compat["years"]:
            _compat_rows.append(f'<div class="pp-kv"><span class="pp-label">Año</span><div class="pp-tags"><span class="pp-tag yr">{compat["years"]}</span></div></div>')
        compat_chips_html = (
            f'<section class="pp-section"><h2 class="pp-h2">Compatibilidad</h2>{"".join(_compat_rows)}</section>'
            if _compat_rows else ''
        )

        # Obtener HTML de productos relacionados
        related_products_html = get_related_products_html(product, products, base_url, canonical_map=canonical_map)
        clean_slug = safe_filename.replace('.html', '')
        canonical_slug = canonical_map.get(p_slug, clean_slug) if p_slug else clean_slug
        _desc_key = (product.get('description') or '').strip().upper()
        h1_title = f"{desc} ({oem_parts[0]})" if (desc_counts.get(_desc_key, 0) > 1 and oem_parts and oem_parts[0] not in desc) else desc

        html_content = template.format(
            id=p_id,
            sku=sku_code,
            slug=p_slug if p_slug else p_id,
            safe_filename=safe_filename,
            clean_filename=canonical_slug,
            description=desc,
            h1_title=h1_title,
            url_description=url_desc,
            category=cat,
            category_slug=cat_slug,
            image_path=img_path,
            image_url_seo=image_url_seo,
            whatsapp_number=whatsapp_number,
            base_url=base_url,
            ga_script=ga_script,
            logo_ext=logo_ext,
            logo_type=logo_type,
            instagram_url=instagram_url,
            facebook_url=facebook_url,
            maps_url=maps_url,
            reviews_url=reviews_url,
            title_description=title_description,
            meta_description=meta_description,
            schema_description=escape_html(desc_paragraph_clean),
            brand_schema_name=brand_schema_name,
            image_alt=image_alt,
            compatibility_card=compatibility_card_html,
            specs_card=specs_card_html,
            description_card=description_card_html,
            schema_compatibility_json=schema_compatibility_json,
            oem_html=oem_html,
            mpn_code=mpn_code,
            price_bs=price_bs_str,
            availability=availability_str,
            price_box_html=price_box_html,
            wa_cta_label=wa_cta_label,
            wa_consult_msg=wa_consult_msg,
            related_products=related_products_html,
            review_author=review_author,
            review_body=review_body,
            pp_css=PP_CSS,
            pp_js=PP_JS,
            status_badge_html=status_badge_html,
            specs_pills_html=specs_pills_html,
            compat_chips_html=compat_chips_html,
            single_variant_json=single_variant_json_attr
        )
        
        # Guardar archivo
        file_path = os.path.join(P_DIR, safe_filename)
        with open(file_path, 'w', encoding='utf-8') as f:
            f.write(html_content)
            
    print(f"Se han generado {len(products)} páginas estáticas en la carpeta /p/")

def generate_sitemap(data):
    products = data.get('products', [])
    today = datetime.now().strftime('%Y-%m-%d')
    base_url = get_site_base_url()
    uuid_pattern = re.compile(r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$')
    
    # Recopilar todas las URLs válidas de productos
    canonical_map = build_canonical_slug_map(products)
    product_urls = []
    import urllib.parse
    import html
    for product in products:
        prod_id = product.get("id")
        p_slug = product.get("slug")
        if prod_id:
            # Omitir si no hay slug, o si el slug es un UUID, o si coincide con el ID, o si es un clon exacto
            if not p_slug or uuid_pattern.match(p_slug) or p_slug == prod_id:
                continue
            if canonical_map.get(p_slug, p_slug) != p_slug:
                continue
            safe_filename = f"{p_slug}.html"
            
            img_path = product.get('image_path', '')
            filename = img_path.split('/')[-1] if img_path else ''
            image_url = f"{base_url.rstrip('/')}/assets/{urllib.parse.quote(filename)}" if filename else ""
            desc = html.escape(product.get('description', 'Repuesto'))
            
            product_urls.append({
                "url": f"{base_url}p/{safe_filename.replace('.html', '')}",
                "image_url": image_url,
                "title": desc
            })
            
    # Dividir en lotes de 1000 URLs
    BATCH_SIZE = 1000
    batches = [product_urls[i:i + BATCH_SIZE] for i in range(0, len(product_urls), BATCH_SIZE)]
    
    # Limpiar sub-sitemaps anteriores para evitar archivos huérfanos
    for filename in os.listdir(BASE_DIR):
        if filename.startswith("sitemap-") and filename.endswith(".xml"):
            try:
                os.remove(os.path.join(BASE_DIR, filename))
            except Exception:
                pass
                
    # Generar sub-sitemaps
    sitemap_filenames = []
    
    # Sitemap 1: páginas principales
    main_sitemap = os.path.join(BASE_DIR, "sitemap-main.xml")
    with open(main_sitemap, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
        f.write('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
        f.write('  <url>\n')
        f.write(f'    <loc>{base_url}</loc>\n')
        f.write(f'    <lastmod>{today}</lastmod>\n')
        f.write('    <changefreq>daily</changefreq>\n')
        f.write('    <priority>1.0</priority>\n')
        f.write('  </url>\n')
        f.write('  <url>\n')
        f.write(f'    <loc>{base_url}informacion</loc>\n')
        f.write(f'    <lastmod>{today}</lastmod>\n')
        f.write('    <changefreq>weekly</changefreq>\n')
        f.write('    <priority>0.9</priority>\n')
        f.write('  </url>\n')
        f.write('  <url>\n')
        f.write(f'    <loc>{base_url}politicas</loc>\n')
        f.write(f'    <lastmod>{today}</lastmod>\n')
        f.write('    <changefreq>monthly</changefreq>\n')
        f.write('    <priority>0.8</priority>\n')
        f.write('  </url>\n')
        
        car_pages = [
            "repuestos-isuzu-caribe-442.html",
            "repuestos-chevrolet-luv.html",
            "repuestos-chevrolet-luv-d-max.html",
            "repuestos-isuzu-rodeo.html",
            "repuestos-isuzu-trooper.html"
        ]
        for car_page in car_pages:
            f.write('  <url>\n')
            f.write(f'    <loc>{base_url}{car_page.replace(".html", "")}</loc>\n')
            f.write(f'    <lastmod>{today}</lastmod>\n')
            f.write('    <changefreq>weekly</changefreq>\n')
            f.write('    <priority>0.9</priority>\n')
            f.write('  </url>\n')
        f.write('</urlset>\n')
    sitemap_filenames.append("sitemap-main.xml")
    
    # Sitemaps de productos en lotes de 100
    for idx, batch in enumerate(batches, start=1):
        filename = f"sitemap-productos-{idx}.xml"
        batch_path = os.path.join(BASE_DIR, filename)
        with open(batch_path, "w", encoding="utf-8") as f:
            f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
            f.write('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n')
            for prod in batch:
                f.write('  <url>\n')
                f.write(f'    <loc>{prod["url"]}</loc>\n')
                if prod.get("image_url"):
                    f.write('    <image:image>\n')
                    f.write(f'      <image:loc>{prod["image_url"]}</image:loc>\n')
                    f.write(f'      <image:title>{prod["title"]}</image:title>\n')
                    f.write('    </image:image>\n')
                f.write(f'    <lastmod>{today}</lastmod>\n')
                f.write('    <changefreq>monthly</changefreq>\n')
                f.write('    <priority>0.8</priority>\n')
                f.write('  </url>\n')
            f.write('</urlset>\n')
        sitemap_filenames.append(filename)
        
    # Generar sitemap index principal
    with open(SITEMAP_FILE, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n')
        f.write('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
        for sm_filename in sitemap_filenames:
            f.write('  <sitemap>\n')
            f.write(f'    <loc>{base_url}{sm_filename}</loc>\n')
            f.write(f'    <lastmod>{today}</lastmod>\n')
            f.write('  </sitemap>\n')
        f.write('</sitemapindex>\n')
        
    total_urls = len(product_urls) + 2
    print(f"Sitemap index generado con {len(sitemap_filenames)} sub-sitemaps ({total_urls} URLs totales)")

def generate_vehicle_pages(base_url):
    try:
        index_path = os.path.join(BASE_DIR, "index.html")
        if os.path.exists(index_path):
            print("[INFO] Generando paginas estaticas por vehiculo a partir de index.html...")
            with open(index_path, "r", encoding="utf-8") as f:
                index_content = f.read()

            vehicles_config = [
                {
                    "filename": "repuestos-isuzu-caribe-442.html",
                    "title": "Repuestos para Isuzu Caribe 442 | Todo Partes Horizonte",
                    "desc": "Encuentra repuestos para Isuzu Caribe 442 en Venezuela. Amortiguadores, partes de motor, embrague y componentes de dirección con envíos a nivel nacional.",
                    "filter": "CARIBE",
                    "card_id": "vehicle-caribe",
                    "h1": "Repuestos para tu Isuzu Caribe 442",
                    "seo_paragraph": "Disponemos de un amplio stock de repuestos para Isuzu Caribe 442 en Caracas. Encuentra componentes de motor (anillos, conchas, empacaduras), tren delantero, amortiguadores, frenos y embrague de alta calidad. Realizamos envíos rápidos a nivel nacional y entregas personales en Boleíta Sur."
                },
                {
                    "filename": "repuestos-chevrolet-luv.html",
                    "title": "Repuestos para Chevrolet Luv | Todo Partes Horizonte",
                    "desc": "Encuentra repuestos para Chevrolet Luv en Venezuela. Amortiguadores, partes de motor, componentes eléctricos y dirección con envíos a nivel nacional.",
                    "filter": "LUV",
                    "card_id": "vehicle-luv",
                    "h1": "Repuestos para tu Chevrolet Luv",
                    "seo_paragraph": "Catálogo completo de repuestos originales y alternativos para Chevrolet Luv en Venezuela. Contamos con partes de motor, suspensión, frenos, filtros y componentes eléctricos. Compra con seguridad en nuestra tienda física en Caracas con envíos nacionales garantizados."
                },
                {
                    "filename": "repuestos-chevrolet-luv-d-max.html",
                    "title": "Repuestos para Chevrolet Luv D-Max | Todo Partes Horizonte",
                    "desc": "Encuentra repuestos para Chevrolet Luv D-Max en Venezuela. Accesorios de motor, tren delantero, filtros y suspensión con envíos a nivel nacional.",
                    "filter": "D-MAX",
                    "card_id": "vehicle-dmax",
                    "h1": "Repuestos para tu Chevrolet Luv D-Max",
                    "seo_paragraph": "Encuentra todos los repuestos para Chevrolet Luv D-Max (motores 2.4, 2.5, 3.0, 3.5) en Caracas. Ofrecemos amortiguadores, bujes, filtros, bombas de agua, kits de tiempo y partes de embrague con disponibilidad inmediata. Envíos nacionales rápidos con Zoom, Tealca, MRW y Domesa."
                },
                {
                    "filename": "repuestos-isuzu-rodeo.html",
                    "title": "Repuestos para Isuzu Rodeo | Todo Partes Horizonte",
                    "desc": "Encuentra repuestos para Isuzu Rodeo en Venezuela. Componentes de suspensión, embrague, motor y frenos con envíos a nivel nacional.",
                    "filter": "RODEO",
                    "card_id": "vehicle-rodeo",
                    "h1": "Repuestos para tu Isuzu Rodeo",
                    "seo_paragraph": "Distribución de autopartes y repuestos para Isuzu Rodeo en Caracas, Venezuela. Partes de suspensión, embrague, motor y sistema de frenos de alta calidad. Escríbenos directamente por WhatsApp para confirmar disponibilidad al instante."
                },
                {
                    "filename": "repuestos-isuzu-trooper.html",
                    "title": "Repuestos para Isuzu Trooper | Todo Partes Horizonte",
                    "desc": "Encuentra repuestos para Isuzu Trooper en Venezuela. Tren delantero, bomba de agua, embrague y frenos con envíos a nivel nacional.",
                    "filter": "TROOPER",
                    "card_id": "vehicle-trooper",
                    "h1": "Repuestos para tu Isuzu Trooper",
                    "seo_paragraph": "Especialistas en repuestos para Isuzu Trooper en Venezuela. Gran surtido de partes para motor 3.2 V6, embrague, bombas de agua, tren delantero y frenos. Ofrecemos atención al cliente personalizada y envíos a todo el país desde Caracas."
                }
            ]

            for v in vehicles_config:
                v_path = os.path.join(BASE_DIR, v["filename"])
                v_content = index_content

                # 1. Reemplazar Title
                v_content = re.sub(r'<title>.*?</title>', f'<title>{v["title"]}</title>', v_content)

                # 2. Reemplazar Meta Description
                v_content = re.sub(
                    r'<meta name="description" content="[^"]*"',
                    f'<meta name="description" content="{v["desc"]}"',
                    v_content
                )

                # 3. Reemplazar Meta Canonical
                v_content = re.sub(
                    r'<link rel="canonical" href="[^"]*"',
                    f'<link rel="canonical" href="{base_url}{v["filename"].replace(".html", "")}"',
                    v_content
                )

                # 4. Reemplazar Open Graph Title, Description, Url
                v_content = re.sub(
                    r'<meta property="og:title" content="[^"]*"',
                    f'<meta property="og:title" content="{v["title"]}"',
                    v_content
                )
                v_content = re.sub(
                    r'<meta property="og:description" content="[^"]*"',
                    f'<meta property="og:description" content="{v["desc"]}"',
                    v_content
                )
                v_content = re.sub(
                    r'<meta property="og:url" content="[^"]*"',
                    f'<meta property="og:url" content="{base_url}{v["filename"].replace(".html", "")}"',
                    v_content
                )

                # 5. Reemplazar h1 de cabecera por div
                v_content = re.sub(
                    r'<h1 class="logo-title"([^>]*)>(.*?)</h1>',
                    r'<div class="logo-title"\1>\2</div>',
                    v_content
                )

                # 6. Insertar H1 de SEO y párrafo de texto local (Visible arriba del filtro)
                # Eliminamos el texto "Filtrar por Vehículo" y ponemos el título y párrafo real
                v_content = v_content.replace(
                    '<h2 class="vehicle-filter-title">Filtrar por Vehículo</h2>',
                    f'<h1 class="vehicle-filter-title" style="text-transform: uppercase;">{v["h1"]}</h1>\n        <p class="vehicle-seo-text">{v["seo_paragraph"]}</p>'
                )

                # 7. Cambiar filtro activo de vehículo en el selector
                v_content = v_content.replace('class="vehicle-card active" id="vehicle-all"', 'class="vehicle-card" id="vehicle-all"')
                v_content = v_content.replace(f'class="vehicle-card" id="{v["card_id"]}"', f'class="vehicle-card active" id="{v["card_id"]}"')

                # 8. Agregar JavaScript de filtro predeterminado (antes de app.min.js, con cualquier ?v=N)
                filter_tag = f"<script>window.defaultVehicleFilter = '{v['filter']}';</script>"
                v_content, n_subs = re.subn(
                    r'(<script defer src="\./app\.min\.js[^"]*"></script>)',
                    lambda m: filter_tag + "\n    " + m.group(1),
                    v_content,
                    count=1
                )
                if n_subs == 0:
                    print(f"   [WARN] No se pudo inyectar el filtro de vehiculo en {v['filename']}")

                with open(v_path, "w", encoding="utf-8") as out_f:
                    out_f.write(v_content)
                print(f"   [OK] Generada pagina de vehiculo: {v['filename']}")
        else:
            print("[WARN] No se encontro index.html para generar paginas de vehiculos.")
    except Exception as e:
        print(f"[ERROR] Error al generar paginas por vehiculo: {e}")

def update_index_seo_links(products):
    import html
    index_path = os.path.join(BASE_DIR, "index.html")
    if not os.path.exists(index_path):
        return
        
    with open(index_path, "r", encoding="utf-8") as f:
        content = f.read()
        
    start_marker = "<!-- INICIO ENLACES SEO -->"
    end_marker = "<!-- FIN ENLACES SEO -->"
    
    if start_marker in content and end_marker in content:
        start_idx = content.find(start_marker) + len(start_marker)
        end_idx = content.find(end_marker)
        
        links = []
        canonical_map = build_canonical_slug_map(products)
        uuid_pattern = re.compile(r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$')
        for product in products:
            prod_id = product.get("id")
            p_slug = product.get("slug")
            if prod_id and p_slug and not uuid_pattern.match(p_slug) and p_slug != prod_id:
                if canonical_map.get(p_slug, p_slug) != p_slug:
                    continue
                desc = html.escape(product.get('description', 'Repuesto'))
                links.append(f'        <a href="/p/{p_slug}">{desc}</a>')
                
        new_links_html = "\n" + "\n".join(links) + "\n        "
        new_content = content[:start_idx] + new_links_html + content[end_idx:]
        
        with open(index_path, "w", encoding="utf-8") as f:
            f.write(new_content)
        print(f"Se actualizaron los enlaces SEO en index.html ({len(links)} enlaces).")

if __name__ == '__main__':
    data = read_products()
    generate_pages(data)
    generate_sitemap(data)
    update_index_seo_links(data.get('products', []))
    base_url = get_site_base_url()
    generate_vehicle_pages(base_url)

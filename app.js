// Configuración Global
        let WHATSAPP_NUMBER = "584242116375";
        let productsData = [];
        let activeCategory = "ALL";
        let activeVehicle = "ALL";
        let searchQuery = "";
        let activeView = "PHOTOS"; // Empezar por fotos por defecto
        window.currentProductId = null;
        let hasNavigatedWithinApp = false;

        // Paginacion Infinita
        let currentFilteredProducts = [];
        let currentProductIndex = 0;
        const productsPerPage = 20;
        let productObserver = null;

        // Estado del Carrito y Funciones de Soporte
        let cart = [];

        // Estado de Filtros (Precio, Stock, Disponibilidad, Ordenación)
        let filterStock = "IN_STOCK"; // "IN_STOCK" (por defecto: ocultar agotados) | "ALL" | "OUT_OF_STOCK"
        let filterPriceMin = null;
        let filterPriceMax = null;
        let filterSort = "DEFAULT"; // "DEFAULT" | "PRICE_ASC" | "PRICE_DESC" | "STOCK_DESC"
        let isFiltersPanelOpen = false;

        // Normaliza texto eliminando acentos para búsqueda insensible a tildes
        function normalizeText(text) {
            if (!text) return '';
            return text.toString()
                       .toLowerCase()
                       .normalize("NFD")
                       .replace(/[\u0300-\u036f]/g, "") // Remueve diacríticos
                       .replace(/[^a-z0-9\s]/g, ""); // Deja solo letras, números y espacios
        }

        const STOPWORDS = new Set([
            'de', 'del', 'para', 'con', 'el', 'la', 'los', 'las', 
            'un', 'una', 'unos', 'unas', 'y', 'o', 'a', 'en', 
            'ano', 'ano', 'anos', 'anos', 'por', 'sus', 'cada',
            'que', 'su', 'al'
        ]);

        function stemWord(word) {
            if (!word || word.length <= 3) return word;
            if (word.endsWith('es')) {
                return word.slice(0, -2);
            }
            if (word.endsWith('s')) {
                return word.slice(0, -1);
            }
            return word;
        }

        function getProductTokens(product) {
            if (product._tokens) return product._tokens;
            
            const text = [
                product.description || '',
                product.category || '',
                product.oem || '',
                (product.keywords || []).join(' ')
            ].join(' ');
            
            const normalized = normalizeText(text);
            const words = normalized.split(/\s+/).filter(w => w.length > 0);
            product._tokens = words.map(stemWord);
            return product._tokens;
        }

        // --- FUNCIONES DE PRECIOS EN BOLÍVARES Y FORMATEO ---
        function formatBs(amount) {
            if (amount == null || isNaN(amount)) return "Bs. 0,00";
            return "Bs. " + Number(amount).toLocaleString("es-VE", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            });
        }

        function getTC() {
            if (typeof PRODUCTS_DATA !== 'undefined' && PRODUCTS_DATA && PRODUCTS_DATA.tc) {
                return Number(PRODUCTS_DATA.tc);
            }
            if (typeof window !== 'undefined' && window.PRODUCTS_DATA && window.PRODUCTS_DATA.tc) {
                return Number(window.PRODUCTS_DATA.tc);
            }
            return 1.0;
        }

        function calculatePriceBs(precioUsd, tcOverride) {
            const rate = tcOverride || getTC();
            return Math.round((Number(precioUsd || 0) * rate) * 100) / 100;
        }

        function sortMedidas(medidas) {
            function parseMedida(m) {
                if (!m) return { isStd: false, num: Infinity, raw: '' };
                const raw = String(m).trim();
                const upper = raw.toUpperCase();
                
                // STD / STANDARD / ESTANDAR siempre de primero
                if (upper === 'STD' || upper === 'STANDARD' || upper === 'ESTANDAR' || upper === 'ESTÁNDAR' || upper.startsWith('STD')) {
                    return { isStd: true, num: -1, raw };
                }

                // Extraer valor numérico inicial (e.g. "010" -> 10, "020" -> 20, "0.25" -> 0.25, "14MM" -> 14)
                const match = upper.match(/^([0-9]+(?:[.,][0-9]+)?)/);
                if (match) {
                    const num = parseFloat(match[1].replace(',', '.'));
                    return { isStd: false, num: isNaN(num) ? Infinity : num, raw };
                }

                return { isStd: false, num: Infinity, raw };
            }

            return [...medidas].sort((a, b) => {
                const itemA = parseMedida(a);
                const itemB = parseMedida(b);

                if (itemA.isStd && !itemB.isStd) return -1;
                if (!itemA.isStd && itemB.isStd) return 1;

                if (itemA.num !== itemB.num) {
                    return itemA.num - itemB.num;
                }

                return itemA.raw.localeCompare(itemB.raw, undefined, { numeric: true, sensitivity: 'base' });
            });
        }

        // Identifica publicaciones promocionales que son kits de motor, tren delantero o combos armables sin enlace directo
        function isPromoKitOrCombo(product) {
            if (!product) return false;
            const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
            const hasLinkedIds = Array.isArray(product.linked_ids) && product.linked_ids.length > 0;
            if (!hasVariants && !hasLinkedIds) {
                return true;
            }
            const cat = (product.category || '').toLowerCase();
            const desc = (product.description || '').toLowerCase();
            if (cat.includes('tren delantero') || cat.includes('kit de motor') || desc.includes('tren delantero') || desc.includes('kit de motor') || desc.includes('combo')) {
                if (!hasVariants) return true;
            }
            return false;
        }

        function getProductPriceInfo(product) {
            const tc = getTC();
            const variants = product.variants || [];

            // Si es un kit promocional o combo armable, no debe marcarse como agotado
            if (isPromoKitOrCombo(product)) {
                return {
                    isAgotado: false,
                    isPromoCombo: true,
                    priceText: "Combo Armable",
                    minPriceBs: 0,
                    hasMultiple: false,
                    availableVariants: []
                };
            }
            
            // Variantes disponibles: precio > 0 y stock > 0
            const availableVariants = variants.filter(v => {
                const p = Number(v.precio_usd || v.precio_venta_usd || 0);
                const s = (v.stock !== undefined && v.stock !== null) ? Number(v.stock) : 0;
                return p > 0 && s > 0;
            });

            const isOutOfStock = product.is_out_of_stock || 
                                (product.total_stock !== undefined && product.total_stock !== null && product.total_stock <= 0) ||
                                (variants.length === 0) ||
                                (availableVariants.length === 0);

            if (isOutOfStock) {
                return { isAgotado: true, isPromoCombo: false, priceText: "Agotado", minPriceBs: 0, hasMultiple: false };
            }

            const pricesBs = availableVariants.map(v => calculatePriceBs(v.precio_usd || v.precio_venta_usd, tc)).filter(p => p > 0);

            if (pricesBs.length === 0) {
                return { isAgotado: true, isPromoCombo: false, priceText: "Agotado", minPriceBs: 0, hasMultiple: false };
            }

            const minPrice = Math.min(...pricesBs);
            const maxPrice = Math.max(...pricesBs);
            const hasMultiple = (maxPrice - minPrice) > 0.01;

            return {
                isAgotado: false,
                isPromoCombo: false,
                priceText: hasMultiple ? `Desde ${formatBs(minPrice)}` : formatBs(minPrice),
                minPriceBs: minPrice,
                hasMultiple: hasMultiple,
                availableVariants: availableVariants
            };
        }

        // Obtiene el precio mínimo en Bolívares para filtrado y ordenación
        function getProductMinPriceBs(product) {
            if (product._cachedMinPriceBs !== undefined) return product._cachedMinPriceBs;
            const priceInfo = getProductPriceInfo(product);
            product._cachedMinPriceBs = priceInfo.minPriceBs || 0;
            return product._cachedMinPriceBs;
        }

        // Inicializar carrito cargándolo de localStorage
        function initCart() {
            try {
                const storedCart = localStorage.getItem('tph_cart') || sessionStorage.getItem('tph_cart');
                if (storedCart) {
                    cart = JSON.parse(storedCart);
                }
            } catch (e) {
                console.error("Error al cargar el carrito:", e);
                cart = [];
            }
            renderCart();
        }

        // Guardar estado del carrito
        function saveCart() {
            try {
                localStorage.setItem('tph_cart', JSON.stringify(cart));
            } catch (e) {
                console.error("Error al guardar el carrito:", e);
            }
        }

        // Vaciar todo el carrito con confirmación
        window.clearCart = function() {
            if (confirm("¿Estás seguro de que deseas vaciar toda tu lista de pedido?")) {
                cart = [];
                saveCart();
                renderCart();
                toggleCart(false);
            }
        };

        // Alternar el cajón del carrito
        function toggleCart(forceOpen) {
            const drawer = document.getElementById('cartDrawer');
            const overlay = document.getElementById('cartOverlay');
            if (!drawer || !overlay) return;

            const isOpen = typeof forceOpen === 'boolean' ? forceOpen : !drawer.classList.contains('active');

            if (isOpen) {
                drawer.classList.add('active');
                overlay.classList.add('active');
                document.body.style.overflow = 'hidden';
            } else {
                drawer.classList.remove('active');
                overlay.classList.remove('active');
                
                const lightboxEl = document.getElementById('lightbox');
                const isLightboxActive = lightboxEl && lightboxEl.classList.contains('active');
                if (!isLightboxActive) {
                    document.body.style.overflow = '';
                }
            }
        }

        // Mapeo inteligente de códigos OEM y palabras clave para deducción de lados y tipos
        const KNOWN_OEM_LADOS = {
            '8-94173-3460': 'Derecho',
            '8-94173-3470': 'Izquierdo',
            '8-97365-0100': 'Derecho',
            '8-97365-0110': 'Izquierdo',
            '8-97365-0120': 'Derecho',
            '8-97365-0130': 'Izquierdo',
            '8-97235-7861': 'Derecho',
            '8-97235-7871': 'Izquierdo',
            '8-94243-2320': 'Derecho',
            'SH-99003': 'Derecho',
            'SH-99004': 'Izquierdo',
            'SH-99009': 'Derecho',
            'SH-99010': 'Izquierdo'
        };

        const KNOWN_OEM_TIPOS = {
            '8-97371-5330': 'Fino / Fino',
            '8-97371-5531': 'Fino / Fino',
            '8-97371-5532': 'Fino / Fino',
            '8-97371-5533': 'Fino / Fino',
            '8-97371-5534': 'Fino / Fino',
            '8-97136-1350': 'Grueso / Grueso',
            '8-97136-1351': 'Grueso / Grueso',
            '8-97136-1352': 'Grueso / Grueso',
            '8-97136-1353': 'Grueso / Grueso',
            '8-97136-1354': 'Grueso / Grueso',
            '93359241-STD': 'Fino / Grueso',
            '93359241-010': 'Fino / Grueso',
            '93359241-020': 'Fino / Grueso',
            '93359241-030': 'Fino / Grueso',
            '93359241-040': 'Fino / Grueso'
        };

        function getVariantMedida(v) {
            if (!v) return '';
            if (v.medida && String(v.medida).trim()) return String(v.medida).trim();
            const code = (v.codigo_oem || '').trim().toUpperCase();
            const m = code.match(/[-/ ](STD|STANDARD|0[1-9][0-9]|0\.[0-9]+|[0-9]{2,3}\s*MM)$/i);
            if (m) {
                return m[1].toUpperCase();
            }
            return '';
        }

        function getVariantLado(v) {
            if (!v) return '';
            if (v.lado && String(v.lado).trim()) return String(v.lado).trim();
            const oem = (v.codigo_oem || '').trim().toUpperCase();
            if (KNOWN_OEM_LADOS[oem]) return KNOWN_OEM_LADOS[oem];
            const text = `${v.subcategoria || ''} ${v.descripcion || ''} ${v.codigo_oem || ''} ${v.brand || ''} ${v.marca || ''}`.toUpperCase();
            const isDer = /\b(DER|DERECHA|DERECHO|RH)\b/i.test(text);
            const isIzq = /\b(IZQ|IZQUIERDA|IZQUIERDO|LH)\b/i.test(text);
            if (isDer && !isIzq) return 'Derecho';
            if (isIzq && !isDer) return 'Izquierdo';
            return '';
        }

        function getVariantTipo(v) {
            if (!v) return '';
            if (v.tipo && String(v.tipo).trim()) return String(v.tipo).trim();
            const oem = (v.codigo_oem || '').trim().toUpperCase();
            if (KNOWN_OEM_TIPOS[oem]) return KNOWN_OEM_TIPOS[oem];
            const text = `${v.subcategoria || ''} ${v.descripcion || ''}`.toUpperCase();
            if (/FINO\s*\/\s*FINO|FINO\s+FINO|F\/F/i.test(text)) return 'Fino / Fino';
            if (/GRUESO\s*\/\s*GRUESO|GRUESO\s+GRUESO|G\/G/i.test(text)) return 'Grueso / Grueso';
            if (/FINO\s*\/\s*GRUESO|FINO\s+GRUESO|F\/G/i.test(text)) return 'Fino / Grueso';
            return '';
        }

        function hasVariantStock(v) {
            if (!v) return false;
            const p = Number(v.precio_usd || v.precio_venta_usd || 0);
            const s = (v.stock !== undefined && v.stock !== null) ? Number(v.stock) : 0;
            return p > 0 && s > 0;
        }

        function productNeedsGuidedSelection(product) {
            if (!product || isPromoKitOrCombo(product)) return false;
            const vars = product.variants || [];
            if (vars.length <= 1) return false;
            const avail = vars.filter(hasVariantStock);
            if (avail.length === 0) return false;
            const hasOversize = vars.some(other => /[-/ ]0[1-9][0-9]$/i.test((other.codigo_oem || '').trim()));
            const resolveMed = (v) => getVariantMedida(v) || (hasOversize ? 'STD' : '');
            const medidas = new Set(vars.map(resolveMed).filter(Boolean));
            const lados = new Set(vars.map(getVariantLado).filter(Boolean));
            const tipos = new Set(vars.map(getVariantTipo).filter(Boolean));
            return tipos.size > 1 || lados.size > 1 || medidas.size > 1 || avail.length > 1;
        }

        // Agregar producto al carrito (soporta variantes de marca, medida, lado y tipo con precio en Bs)
        function addToCart(productId, selectedVariant) {
            const product = productsData.find(p => p.id === productId);
            if (!product) return;

            if (!selectedVariant && productNeedsGuidedSelection(product)) {
                openLightbox(productId);
                return;
            }

            incrementInteractionCount();
            const tc = getTC();

            const variant = selectedVariant || (product.variants && product.variants.length > 0 ? (product.variants.find(hasVariantStock) || product.variants[0]) : null);
            const brand = variant ? (variant.marca || variant.brand || null) : null;
            const medida = variant ? getVariantMedida(variant) : null;
            const lado = variant ? getVariantLado(variant) : null;
            const tipo = variant ? getVariantTipo(variant) : null;
            const priceBs = variant && (variant.precio_usd || variant.precio_venta_usd) ? calculatePriceBs(variant.precio_usd || variant.precio_venta_usd, tc) : 0;
            const cartItemId = `${product.id}_${brand || ''}_${medida || ''}_${lado || ''}_${tipo || ''}`;

            const existingItem = cart.find(item => item.cartItemId === cartItemId || (!item.cartItemId && item.id === productId));
            if (existingItem) {
                existingItem.quantity += 1;
                existingItem.cartItemId = cartItemId;
                if (!existingItem.brand && brand) existingItem.brand = brand;
                if (!existingItem.medida && medida) existingItem.medida = medida;
                if (!existingItem.lado && lado) existingItem.lado = lado;
                if (!existingItem.tipo && tipo) existingItem.tipo = tipo;
                if (!existingItem.price_bs && priceBs) existingItem.price_bs = priceBs;
            } else {
                cart.push({
                    cartItemId: cartItemId,
                    id: product.id,
                    description: product.description,
                    category: product.category,
                    image_path: product.image_path,
                    brand: brand,
                    medida: medida,
                    lado: lado,
                    tipo: tipo,
                    price_bs: priceBs,
                    quantity: 1
                });
            }

            saveCart();
            renderCart();

            // Rastrear evento en Cloudflare KV + GA4 + Meta Pixel
            trackEvent('add_to_cart', {
                currency: 'VES',
                value: priceBs,
                origen: 'catalogo_page',
                image_path: product.image_path || '',
                items: [{
                    item_id: product.id,
                    item_name: product.description,
                    item_category: product.category,
                    item_variant: brand || '',
                    price: priceBs,
                    quantity: 1
                }]
            });

            animateAddToCartBtn(productId);
            animateFabBadge();
        }

        // Quitar un producto del carrito
        function removeFromCart(cartItemId) {
            cart = cart.filter(item => (item.cartItemId || item.id) !== cartItemId);
            saveCart();
            renderCart();
        }

        // Modificar cantidad (+1 o -1)
        function updateCartQty(cartItemId, delta) {
            const item = cart.find(item => (item.cartItemId || item.id) === cartItemId);
            if (!item) return;

            item.quantity += delta;
            if (item.quantity <= 0) {
                removeFromCart(cartItemId);
            } else {
                saveCart();
                renderCart();
            }
        }

        // Renderizar dinámicamente los elementos dentro del carrito
        function renderCart() {
            const container = document.getElementById('cartItemsContainer');
            const totalItemsEl = document.getElementById('cartTotalItems');
            const badgeEl = document.getElementById('fabCartBadge');
            const fabTextEl = document.getElementById('fabWhatsappText');
            const submitLabelEl = document.getElementById('cartSubmitLabel');

            if (!container || !totalItemsEl || !badgeEl) return;

            let totalQty = 0;
            let totalBs = 0;

            if (cart.length === 0) {
                const q = (searchQuery || '').trim();
                const directMsg = q
                    ? `¡Hola TODO PARTES HORIZONTE! Estaba buscando "${q}" en su catálogo web y necesito asesoría.`
                    : `¡Hola TODO PARTES HORIZONTE! Vengo desde su catálogo web y tengo una consulta sobre un repuesto.`;
                const directWaHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(directMsg)}`;
                container.innerHTML = `
                    <div class="cart-empty">
                        <svg aria-hidden="true" viewBox="0 0 24 24">
                            <path d="M7 18c-1.1 0-1.99.9-1.99 2S5.9 22 7 22s2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45c-.16.28-.25.61-.25.96 0 1.1.9 2 2 2h12v-2H7.42c-.14 0-.25-.11-.25-.25l.03-.12.9-1.63h7.45c.75 0 1.41-.41 1.75-1.03l3.58-6.49c.08-.14.12-.31.12-.48 0-.55-.45-1-1-1H5.21l-.94-2H1zm16 16c-1.1 0-1.99.9-1.99 2s.89 2 1.99 2 2-.9 2-2-.9-2-2-2z"/>
                        </svg>
                        <p>Tu lista de pedido está vacía</p>
                        <span style="font-size: 12px; color: var(--text-muted); max-width: 260px;">Agrega piezas con "+ Lista" para pedir varias juntas, o escríbenos directo si tienes dudas.</span>
                        <a href="${directWaHref}" target="_blank" rel="noopener noreferrer" class="cart-empty-wa-btn" onclick="trackEvent('contacto_whatsapp', { origen: 'cart_empty_direct' })">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                            <span>Escribir duda por WhatsApp</span>
                        </a>
                    </div>
                `;
            } else {
                let html = '';
                cart.forEach(item => {
                    const cId = item.cartItemId || item.id;
                    totalQty += item.quantity;
                    const itemSubtotalBs = (item.price_bs || 0) * item.quantity;
                    totalBs += itemSubtotalBs;

                    const variantDetails = [];
                    if (item.brand) variantDetails.push(`Marca: <strong>${item.brand}</strong>`);
                    if (item.lado) variantDetails.push(`Lado: <strong>${item.lado}</strong>`);
                    if (item.tipo) variantDetails.push(`Tipo: <strong>${item.tipo}</strong>`);
                    if (item.medida) variantDetails.push(`Medida: <strong>${item.medida}</strong>`);
                    const variantStr = variantDetails.length > 0 ? `<div style="font-size: 11px; color: var(--text-secondary); margin-top: 2px;">${variantDetails.join(' · ')}</div>` : '';
                    const priceStr = item.price_bs ? `<div style="font-size: 12px; font-weight: 800; color: var(--text-primary); margin-top: 4px;">${formatBs(itemSubtotalBs)}</div>` : '';

                    html += `
                        <div class="cart-item" id="cart-item-${cId}">
                            <img src="${item.image_path}" alt="${item.description}" class="cart-item-img" width="60" height="60" loading="lazy" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src.split('?')[0]+'?v='+Date.now();}">
                            <div class="cart-item-info">
                                <span class="cart-item-category">${item.category}</span>
                                <div class="cart-item-title" title="${item.description}">${item.description}</div>
                                ${variantStr}
                                ${priceStr}
                                <div class="cart-item-controls" style="margin-top: 6px;">
                                    <button class="cart-qty-btn" onclick="updateCartQty('${cId}', -1)" aria-label="Disminuir cantidad">-</button>
                                    <span class="cart-item-qty">${item.quantity}</span>
                                    <button class="cart-qty-btn" onclick="updateCartQty('${cId}', 1)" aria-label="Incrementar cantidad">+</button>
                                </div>
                            </div>
                            <button class="cart-item-remove" onclick="removeFromCart('${cId}')" aria-label="Eliminar repuesto">
                                <svg aria-hidden="true" viewBox="0 0 24 24">
                                    <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
                                </svg>
                            </button>
                        </div>
                    `;
                });

                const deliveryFeeBs = (window.TPHDelivery && typeof window.TPHDelivery.getDeliveryFeeBs === 'function')
                    ? window.TPHDelivery.getDeliveryFeeBs('cart')
                    : 0;
                if (totalBs > 0 || deliveryFeeBs > 0) {
                    const allPriced = cart.length > 0 && cart.every(i => Number(i.price_bs) > 0);
                    const totalLabel = deliveryFeeBs > 0
                        ? (allPriced ? 'Repuestos:' : 'Subtotal repuestos:')
                        : (allPriced ? 'Total del Pedido:' : 'Subtotal Confirmado:');
                    const itemsRow = totalBs > 0 ? `
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 13px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase;">${totalLabel}</span>
                            <span style="font-size: 18px; font-weight: 800; color: #ffffff; font-family: 'Outfit', sans-serif;">${formatBs(totalBs)}</span>
                        </div>
                    ` : '';
                    const deliveryRow = deliveryFeeBs > 0 ? `
                        <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; color: #6ee7a8; margin-top: ${totalBs > 0 ? '6px' : '0'};">
                            <span>Delivery zona:</span>
                            <strong>+${formatBs(deliveryFeeBs)}</strong>
                        </div>
                        ${totalBs > 0 ? `
                        <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; margin-top: 8px; border-top: 1px solid rgba(255,255,255,0.12);">
                            <span style="font-size: 13px; font-weight: 800; color: #ffffff; text-transform: uppercase;">${allPriced ? 'Total con Delivery:' : 'Subtotal con Delivery:'}</span>
                            <span style="font-size: 18px; font-weight: 800; color: #6ee7a8; font-family: 'Outfit', sans-serif;">${formatBs(totalBs + deliveryFeeBs)}</span>
                        </div>` : ''}
                    ` : '';
                    html += `
                        <div style="padding: 14px; background: rgba(255, 106, 0, 0.08); border: 1px solid rgba(255, 106, 0, 0.2); border-radius: 10px; margin-top: 12px;">
                            ${itemsRow}
                            ${deliveryRow}
                        </div>
                    `;
                }

                container.innerHTML = html;
            }

            const clearBtn = document.getElementById('cartClearBtn');
            if (clearBtn) {
                clearBtn.style.display = cart.length === 0 ? 'none' : 'block';
            }

            const delMount = document.getElementById('cartDeliveryMount');
            if (delMount) {
                delMount.style.display = cart.length === 0 ? 'none' : '';
            }
            if (cart.length === 0 && window.TPHDelivery && typeof window.TPHDelivery.getState === 'function') {
                const st = window.TPHDelivery.getState('cart');
                if (st && (st.mode || st.isExpanded)) {
                    window.TPHDelivery.reset('cart');
                }
            }

            totalItemsEl.innerText = totalQty;
            badgeEl.innerText = totalQty;
            if (fabTextEl) {
                fabTextEl.innerText = totalQty > 0 ? `Ver Pedido (${totalQty})` : '¿Dudas? WhatsApp';
            }
            if (submitLabelEl) {
                submitLabelEl.innerText = totalQty > 0 ? 'Enviar Pedido por WhatsApp' : 'Consultar duda por WhatsApp';
            }

            if (totalQty > 0) {
                badgeEl.classList.add('active');
            } else {
                badgeEl.classList.remove('active');
            }
        }

        // Animar el botón de agregar
        function animateAddToCartBtn(productId) {
            const btns = [
                document.getElementById(`btn-add-${productId}`),
                document.getElementById('lightboxAddBtn')
            ];

            btns.forEach(btn => {
                if (!btn) return;
                const isLightboxBtn = btn.id === 'lightboxAddBtn';
                const originalHTML = btn.innerHTML;

                btn.style.background = 'var(--accent-orange)';
                btn.style.color = '#ffffff';
                btn.innerHTML = `
                    <svg aria-hidden="true" viewBox="0 0 24 24" style="width: 16px; height: 16px; fill: currentColor;">
                        <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
                    </svg>
                    <span>${isLightboxBtn ? '¡Agregado a la lista!' : '¡Agregado!'}</span>
                `;

                setTimeout(() => {
                    btn.style.background = '';
                    btn.style.color = '';
                    btn.innerHTML = originalHTML;
                }, 1200);
            });
        }

        // Efecto visual de rebote en el FAB
        function animateFabBadge() {
            const badgeEl = document.getElementById('fabCartBadge');
            if (!badgeEl) return;
            
            badgeEl.style.transform = 'scale(1.4)';
            setTimeout(() => {
                badgeEl.style.transform = '';
            }, 300);
        }

        // Construir el mensaje de cotización consolidado y enviar a WhatsApp
        function sendCartToWhatsApp() {
            if (cart.length === 0) {
                const q = (searchQuery || '').trim();
                const msg = q
                    ? `¡Hola TODO PARTES HORIZONTE! Estaba buscando "${q}" en su catálogo web y necesito asesoría.`
                    : `¡Hola TODO PARTES HORIZONTE! Vengo desde su catálogo web y tengo una consulta sobre un repuesto.`;
                trackEvent('contacto_whatsapp', { origen: 'cart_empty_cta' });
                window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`, '_blank');
                return;
            }

            if (window.TPHDelivery && typeof window.TPHDelivery.validate === 'function') {
                const check = window.TPHDelivery.validate('cart');
                if (!check.valid) return;
            }

            let totalBs = 0;
            let totalQty = 0;
            let pricedCount = 0;
            cart.forEach(item => {
                totalQty += item.quantity;
                if (Number(item.price_bs) > 0) pricedCount += 1;
            });
            const allPriced = pricedCount === cart.length;

            let msg = allPriced
                ? `¡Hola TODO PARTES HORIZONTE! Quiero realizar el siguiente pedido desde su catálogo web:\n\n`
                : pricedCount > 0
                    ? `¡Hola TODO PARTES HORIZONTE! Quiero armar el siguiente pedido desde su catálogo web:\n\n`
                    : `¡Hola TODO PARTES HORIZONTE! Vengo desde su catálogo web y quiero confirmar precio y disponibilidad de:\n\n`;

            cart.forEach((item, index) => {
                const unitBs = Number(item.price_bs) || 0;
                const subtotalBs = unitBs * item.quantity;
                totalBs += subtotalBs;

                const details = [];
                if (item.brand) details.push(`Marca: ${item.brand}`);
                if (item.lado) details.push(`Lado: ${item.lado}`);
                if (item.tipo) details.push(`Tipo: ${item.tipo}`);
                if (item.medida) details.push(`Medida: ${item.medida}`);

                const qtyStr = unitBs > 0 && item.quantity > 1
                    ? `Cant.: ${item.quantity} (${formatBs(unitBs)} c/u)`
                    : `Cant.: ${item.quantity}`;
                const pricePart = unitBs > 0 ? `*${formatBs(subtotalBs)}*` : `Precio: Por confirmar`;

                const metaParts = [];
                if (details.length > 0) metaParts.push(details.join(' · '));
                metaParts.push(qtyStr);
                metaParts.push(pricePart);

                msg += `*${index + 1}.* ${item.description}\n`;
                msg += `   • ${metaParts.join(' | ')}\n\n`;
            });

            const deliveryAddon = (window.TPHDelivery && typeof window.TPHDelivery.formatWhatsAppAddon === 'function')
                ? window.TPHDelivery.formatWhatsAppAddon('cart', totalBs)
                : '';
            const itemWord = totalQty === 1 ? '1 repuesto' : `${totalQty} repuestos`;
            if (allPriced && totalBs > 0) {
                msg += `*Total (${itemWord}):* ${formatBs(totalBs)}\n`;
                if (deliveryAddon) msg += `${deliveryAddon}\n`;
                msg += `\n¿Me confirman disponibilidad y los datos de pago para concretar la compra? ¡Gracias!`;
            } else if (totalBs > 0) {
                msg += `*Subtotal confirmado:* ${formatBs(totalBs)} _(faltan repuestos por confirmar precio)_\n`;
                if (deliveryAddon) msg += `${deliveryAddon}\n`;
                msg += `\n¿Me confirman disponibilidad y el total final para concretar la compra? ¡Gracias!`;
            } else {
                if (deliveryAddon) msg += `${deliveryAddon}\n\n`;
                msg += `Quedo atento a su respuesta para concretar la compra. ¡Gracias!`;
            }

            trackEvent('enviar_pedido_whatsapp', {
                currency: 'VES',
                value: totalBs,
                items: cart.map(i => ({ item_id: i.id, item_name: i.description, item_category: i.category, quantity: i.quantity })),
                cantidad_items: cart.length,
                monto_total: totalBs,
                descripcion: 'El usuario envió un pedido al WhatsApp de la tienda',
                origen: 'cart_checkout'
            });

            const waMsgEncoded = encodeURIComponent(msg);
            const waUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${waMsgEncoded}`;
            window.open(waUrl, '_blank');
        }

        // Sincronizar el estado actual del catálogo con la URL de la barra del navegador
        function syncStateToURL(pushNewState = false) {
            const params = new URLSearchParams();
            if (activeVehicle && activeVehicle !== 'ALL') {
                params.set('vehiculo', activeVehicle);
            }
            if (activeCategory && activeCategory !== 'ALL') {
                params.set('categoria', activeCategory);
            }
            if (searchQuery && searchQuery.trim() !== '') {
                params.set('buscar', searchQuery);
            }
            if (activeView && activeView !== 'PHOTOS') {
                params.set('vista', activeView);
            }
            
            const isLightboxActive = lightbox && lightbox.classList.contains('active');
            if (isLightboxActive && window.currentProductId) {
                const p = productsData.find(prod => prod.id === window.currentProductId);
                params.set('producto', p && p.slug ? p.slug : window.currentProductId);
            }

            const queryString = params.toString() ? '?' + params.toString() : '';
            const newUrl = window.location.pathname + queryString;

            const stateData = {
                view: activeView,
                category: activeCategory,
                vehicle: activeVehicle,
                search: searchQuery,
                lightbox: isLightboxActive,
                productId: window.currentProductId || null
            };

            if (pushNewState) {
                history.pushState(stateData, "", newUrl);
                hasNavigatedWithinApp = true;
            } else {
                if (window.location.search !== queryString) {
                    history.replaceState(stateData, "", newUrl);
                }
            }
        }

        // Cargar y reconstruir el estado visual en base a los parámetros de la URL
        function parseURLState() {
            const urlParams = new URLSearchParams(window.location.search);
            const initVehicle = urlParams.get('vehiculo') || window.defaultVehicleFilter || 'ALL';
            const initCategoryRaw = urlParams.get('categoria') || 'ALL';
            
            // Helper para obtener slug
            const getSlug = (text) => {
                if (!text) return '';
                return text.toString()
                           .toLowerCase()
                           .normalize("NFD")
                           .replace(/[\u0300-\u036f]/g, "")
                           .replace(/[^a-z0-9]+/g, "-")
                           .replace(/^-+|-+$/g, "");
            };
            
            // Resolver slug de categoría a su nombre real
            let initCategory = initCategoryRaw;
            if (initCategoryRaw && initCategoryRaw !== 'ALL' && productsData && productsData.length > 0) {
                const targetSlug = getSlug(initCategoryRaw);
                const foundProduct = productsData.find(p => getSlug(p.category) === targetSlug);
                if (foundProduct) {
                    initCategory = foundProduct.category;
                }
            }

            const initSearch = urlParams.get('buscar') || '';
            const initView = urlParams.get('vista') || 'PHOTOS';
            const initProduct = urlParams.get('producto');

            activeVehicle = initVehicle;
            activeCategory = initCategory;
            searchQuery = initSearch;
            if (searchInput) searchInput.value = initSearch;
            const btnClearSearch = document.getElementById('btnClearSearch');
            if (btnClearSearch) btnClearSearch.style.display = initSearch.trim() ? 'flex' : 'none';

            // Actualizar clases activas en los botones de vehículos
            document.querySelectorAll('.vehicle-card').forEach(card => {
                card.classList.remove('active');
            });
            const filterId = `vehicle-${activeVehicle.toLowerCase().replace('-', '')}`;
            const activeCard = document.getElementById(filterId);
            if (activeCard) activeCard.classList.add('active');

            // Actualizar píldoras de categorías activas
            renderCategories();

             if (initView === 'PHOTOS' || initCategory !== 'ALL' || initSearch !== '') {
                activeView = 'PHOTOS';
                if (btnViewPhotos) btnViewPhotos.classList.add('active');
                if (btnViewFolders) btnViewFolders.classList.remove('active');
                if (categoriesScrollContainer) categoriesScrollContainer.style.display = initSearch !== '' ? 'none' : 'block';
                if (productsGrid) productsGrid.style.display = 'grid';
                if (foldersGrid) foldersGrid.style.display = 'none';
                renderProducts();
                
                const navBack = document.getElementById('navBackContainer');
                if (navBack) {
                    navBack.style.display = (activeCategory !== 'ALL' || initSearch !== '') ? 'flex' : 'none';
                }
                const viewTitle = document.getElementById('currentViewTitle');
                if (viewTitle) {
                    viewTitle.innerText = activeCategory === 'ALL' ? 'Catálogo' : activeCategory;
                }
                
                // Activar pill en el scroll de categorías
                document.querySelectorAll('.category-pill').forEach(pill => {
                    if (pill.getAttribute('data-category') === activeCategory) {
                        pill.classList.add('active');
                    } else {
                        pill.classList.remove('active');
                    }
                });
            } else {
                // Vista de carpetas
                activeView = 'FOLDERS';
                if (btnViewPhotos) btnViewPhotos.classList.remove('active');
                if (btnViewFolders) btnViewFolders.classList.add('active');
                if (categoriesScrollContainer) categoriesScrollContainer.style.display = 'none';
                if (productsGrid) productsGrid.style.display = 'none';
                if (foldersGrid) foldersGrid.style.display = 'grid';
                const navBack = document.getElementById('navBackContainer');
                if (navBack) {
                    navBack.style.display = 'none';
                }
                renderFolders();
                updateFilterUI();
            }

            // Control de lightbox
            if (initProduct) {
                const matchedProduct = productsData.find(p => p.slug === initProduct || p.id === initProduct);
                if (matchedProduct) {
                    window.currentProductId = matchedProduct.id;
                    openLightboxDirect(matchedProduct.id);
                } else {
                    closeLightboxDirect();
                }
            } else {
                closeLightboxDirect();
            }
        }

        // Abre el modal directamente sin empujar estados de historial redundantes
        function openLightboxDirect(productId) {
            const product = productsData.find(p => p.id === productId);
            if (!product) return;

            // Increment feedback interaction
            incrementInteractionCount();

            lightboxImg.dataset.retried = '';
            lightboxImg.onerror = function() {
                if (!this.dataset.retried) {
                    this.dataset.retried = '1';
                    this.src = this.src.split('?')[0] + '?v=' + Date.now();
                }
            };
            lightboxImg.src = product.image_path;
            lightboxImg.alt = product.description;
            lightboxImg.style.cursor = 'pointer';
            lightboxImg.title = 'Haz clic para abrir la página individual y compartirla';
            lightboxImg.onclick = () => {
                window.location.href = `/p/${product.slug || product.id}`;
            };
            lightboxBadge.innerText = product.category;
            lightboxDesc.innerText = product.description;

            window.__lbBaseWaMsg = '';
            window.__lbPriceBs = 0;
            window.__refreshLightboxWaHref = function () {
                if (!lightboxActionBtn || !window.__lbBaseWaMsg) return;
                const addon = (window.TPHDelivery && typeof window.TPHDelivery.formatWhatsAppAddon === 'function')
                    ? window.TPHDelivery.formatWhatsAppAddon('lightbox', window.__lbPriceBs || 0)
                    : '';
                const finalMsg = addon ? `${window.__lbBaseWaMsg}\n${addon}` : window.__lbBaseWaMsg;
                lightboxActionBtn.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(finalMsg)}`;
            };

            const lbDelMount = document.getElementById('lightboxDeliveryMount');
            if (lbDelMount && window.TPHDelivery) {
                window.TPHDelivery.reset('lightbox');
                window.TPHDelivery.mount('lightbox', lbDelMount, {
                    basePath: './',
                    onChange: () => {
                        if (typeof window.__refreshLightboxWaHref === 'function') {
                            window.__refreshLightboxWaHref();
                        }
                    }
                });
            }

            // Actualizar título y metadatos dinámicamente para indexabilidad SEO de Google
            window.originalTitle = window.originalTitle || document.title;
            const descMeta = document.querySelector('meta[name="description"]');
            window.originalDesc = window.originalDesc || (descMeta ? descMeta.getAttribute('content') : '');
            
            document.title = `${product.description} | TODO PARTES HORIZONTE`;
            if (descMeta) {
                descMeta.setAttribute('content', `Consigue ${product.description} en TODO PARTES HORIZONTE. Repuesto de categoría ${product.category}. Consulta disponibilidad por WhatsApp.`);
            }
            
            // Referencias a elementos del Lightbox
            const lightboxOemContainer = document.getElementById('lightboxOemContainer');
            const lightboxOemChips = document.getElementById('lightboxOemChips');
            const lightboxPriceBox = document.getElementById('lightboxPriceBox');
            const lightboxPriceVal = document.getElementById('lightboxPriceVal');
            const lightboxStockBadge = document.getElementById('lightboxStockBadge');
            const lightboxStockStatusPill = document.getElementById('lightboxStockStatusPill');
            const lightboxStockPillText = document.getElementById('lightboxStockPillText');
            const lightboxCurrencySymbol = document.getElementById('lightboxCurrencySymbol');
            const lightboxVariantsContainer = document.getElementById('lightboxVariantsContainer');

            // Renderizar chips OEM interactivos con 1-click copy
            if (lightboxOemContainer && lightboxOemChips) {
                if (product.oem && String(product.oem).trim()) {
                    const rawOems = String(product.oem).split(/[\/,;]/).map(s => s.trim()).filter(s => s.length > 0);
                    const uniqueOems = [...new Set(rawOems)];
                    if (uniqueOems.length > 0) {
                        const principalOem = uniqueOems[0];
                        lightboxOemChips.innerHTML = `
                            <span class="oem-chip" data-oem="${principalOem}" title="Clic para copiar código OEM">
                                ${principalOem}
                                <svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
                            </span>
                        `;

                        lightboxOemChips.querySelectorAll('.oem-chip').forEach(chip => {
                            chip.onclick = (e) => {
                                e.stopPropagation();
                                const code = chip.getAttribute('data-oem');
                                trackEvent('copiar_oem', { codigo_oem: code, origen: 'catalogo_lightbox' });
                                navigator.clipboard.writeText(code).then(() => {
                                    const orig = chip.innerHTML;
                                    chip.innerHTML = `${code} <svg viewBox="0 0 24 24" style="width:11px;height:11px;fill:var(--accent-green);vertical-align:middle;margin-left:3px;"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>`;
                                    setTimeout(() => { chip.innerHTML = orig; }, 1500);
                                });
                            };
                        });
                        lightboxOemContainer.style.display = 'flex';
                    } else {
                        lightboxOemContainer.style.display = 'none';
                    }
                } else {
                    lightboxOemContainer.style.display = 'none';
                }
            }

            const tc = getTC();
            const variants = product.variants || [];
            let selectedVariant = null;

            // Función para resolver la medida de la variante (si no está explícita, inferirla del codigo_oem)
            function getVariantMedida(v) {
                if (v.medida && String(v.medida).trim()) return String(v.medida).trim();
                const code = (v.codigo_oem || '').trim().toUpperCase();
                const m = code.match(/[-/ ](STD|STANDARD|0[1-9][0-9]|0\.[0-9]+|[0-9]{2,3}\s*MM)$/i);
                if (m) {
                    return m[1].toUpperCase();
                }
                const hasOversize = variants.some(other => /[-/ ]0[1-9][0-9]$/i.test((other.codigo_oem || '').trim()));
                if (hasOversize) {
                    return 'STD';
                }
                return '';
            }

            // Medidas distintas si existen, ordenadas estrictamente (STD primero, luego numérico creciente)
            const distinctMedidas = sortMedidas([...new Set(variants.map(v => getVariantMedida(v)).filter(m => m && m.trim() !== ''))]);
            
            // Lados distintos si existen (Derecho / Izquierdo)
            const distinctLados = [...new Set(variants.map(v => getVariantLado(v)).filter(Boolean))];

            // Tipos / Versiones distintas si existen (Fino/Fino, Grueso/Grueso)
            const distinctTipos = [...new Set(variants.map(v => getVariantTipo(v)).filter(Boolean))];

            const allAvailableVariants = variants.filter(hasVariantStock);
            const needTipo = distinctTipos.length > 1;
            const needLado = distinctLados.length > 1;
            const needMedida = distinctMedidas.length > 1;
            const requiresGuidedSelection = !isPromoKitOrCombo(product) && allAvailableVariants.length > 0 && (
                needTipo || needLado || needMedida || allAvailableVariants.length > 1
            );

            // Inicializar opciones: sin preselección si requiere selección guiada fase por fase
            let activeTipo = distinctTipos.length === 1 ? distinctTipos[0] : (requiresGuidedSelection ? null : (distinctTipos[0] || null));
            let activeLado = distinctLados.length === 1 ? distinctLados[0] : (requiresGuidedSelection ? null : (distinctLados[0] || null));
            let activeMedida = distinctMedidas.length === 1 ? distinctMedidas[0] : (requiresGuidedSelection ? null : (distinctMedidas[0] || null));
            selectedVariant = requiresGuidedSelection ? null : (allAvailableVariants[0] || null);

            function hasTipoStock(t) {
                return variants.some(v => getVariantTipo(v) === t && hasVariantStock(v));
            }

            function hasLadoStock(l) {
                return variants.some(v => (!needTipo || !activeTipo || getVariantTipo(v) === activeTipo) && getVariantLado(v) === l && hasVariantStock(v));
            }

            function hasMedidaStock(m) {
                return variants.some(v =>
                    (!needTipo || !activeTipo || getVariantTipo(v) === activeTipo) &&
                    (!needLado || !activeLado || getVariantLado(v) === activeLado) &&
                    getVariantMedida(v) === m &&
                    hasVariantStock(v)
                );
            }

            function getMatchingVariants() {
                let pool = variants;
                if (needTipo) {
                    if (!activeTipo) return [];
                    pool = pool.filter(v => getVariantTipo(v) === activeTipo);
                }
                if (needLado) {
                    if (!activeLado) return [];
                    pool = pool.filter(v => getVariantLado(v) === activeLado);
                }
                if (needMedida) {
                    if (!activeMedida) return [];
                    pool = pool.filter(v => getVariantMedida(v) === activeMedida);
                } else if (activeMedida && distinctMedidas.length === 1) {
                    pool = pool.filter(v => getVariantMedida(v) === activeMedida);
                }
                return pool;
            }

            function getFilteredAvailableVariants() {
                return getMatchingVariants().filter(hasVariantStock);
            }

            function getPendingStepInfo() {
                let stepNum = 1;
                if (needTipo) {
                    if (!activeTipo) {
                        return { stepNum, label: 'la versión / ranura', shortBtn: 'Selecciona Versión arriba ↑', selector: '[data-step-section="tipo"]' };
                    }
                    stepNum++;
                }
                if (needLado) {
                    if (!activeLado) {
                        return { stepNum, label: 'el lado del vehículo', shortBtn: 'Selecciona Lado arriba ↑', selector: '[data-step-section="lado"]' };
                    }
                    stepNum++;
                }
                if (needMedida) {
                    if (!activeMedida) {
                        return { stepNum, label: 'la medida del motor', shortBtn: 'Selecciona Medida arriba ↑', selector: '[data-step-section="medida"]' };
                    }
                    stepNum++;
                }
                if (!selectedVariant) {
                    return { stepNum, label: 'la marca', shortBtn: 'Selecciona Marca arriba ↑', selector: '[data-step-section="marca"]' };
                }
                return null;
            }

            function highlightPendingStep() {
                const pending = getPendingStepInfo();
                if (!pending || !lightboxVariantsContainer) return;
                const block = lightboxVariantsContainer.querySelector(pending.selector) || lightboxVariantsContainer;
                block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                block.classList.remove('pulse-attention');
                void block.offsetWidth;
                block.classList.add('pulse-attention');
                setTimeout(() => block.classList.remove('pulse-attention'), 950);
            }

            function renderLightboxVariants() {
                if (!lightboxVariantsContainer) return;
                lightboxVariantsContainer.innerHTML = '';

                // Si es un kit promocional o combo armable sin variantes fijas
                if (isPromoKitOrCombo(product)) {
                    lightboxVariantsContainer.innerHTML = `
                        <div style="background: rgba(255, 106, 0, 0.08); border: 1px solid rgba(255, 106, 0, 0.3); border-radius: 14px; padding: 16px; margin-top: 10px; color: var(--text-secondary); font-size: 13.5px; line-height: 1.55;">
                            <strong style="color: #ffffff; display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 14px;">
                                <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; fill: var(--accent-orange);"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
                                Kit Promocional • Combo Armable
                            </strong>
                            Esta publicación es un combo armable a la medida. Contáctanos por WhatsApp para consultar las piezas disponibles y cotizar el kit exacto para tu vehículo.
                        </div>
                    `;
                    return;
                }

                const tipoReady = !needTipo || Boolean(activeTipo);
                const ladoReady = tipoReady && (!needLado || Boolean(activeLado));
                const medidaReady = ladoReady && (!needMedida || Boolean(activeMedida));
                const availablePool = medidaReady ? getFilteredAvailableVariants() : [];

                // Si todas las fases previas están listas:
                // - Producto de opción única: autoseleccionar la única variante.
                // - Producto guiado donde el usuario ya eligió fase previa (tipo/lado/medida) y sólo existe 1 marca disponible: autoseleccionarla.
                // - Si hay 2+ marcas disponibles: mantener sin preselección hasta que el cliente toque su marca preferida.
                if (medidaReady) {
                    if (!requiresGuidedSelection) {
                        selectedVariant = availablePool[0] || null;
                    } else if ((needTipo || needLado || needMedida) && availablePool.length === 1) {
                        selectedVariant = availablePool[0];
                    } else if (selectedVariant && !availablePool.some(v => (v.id_variante && selectedVariant.id_variante && v.id_variante === selectedVariant.id_variante) || v === selectedVariant)) {
                        selectedVariant = null;
                    }
                } else {
                    selectedVariant = null;
                }

                let containerHtml = '';
                let stepIdx = 1;

                // 1. Selector de Tipo / Ranura (ej. Fino/Fino vs Grueso/Grueso en Anillos)
                if (needTipo) {
                    const stepBadge = requiresGuidedSelection ? `<span class="step-badge ${activeTipo ? 'done' : 'current'}">Paso ${stepIdx}</span>` : '';
                    stepIdx++;
                    containerHtml += `
                        <div class="variant-section-block" data-step-section="tipo">
                            <div class="section-header-title">
                                <span>${stepBadge}Versión / Ranura:</span>
                                <span class="count-badge">${ activeTipo ? activeTipo : 'Selecciona una opción' }</span>
                            </div>
                            <div class="measures-grid-pills">
                                ${distinctTipos.map(t => {
                                    const inStock = hasTipoStock(t);
                                    return `
                                        <button type="button" class="pill-measure pill-tipo ${t === activeTipo ? 'active' : ''} ${!inStock ? 'pill-out' : ''}" data-tipo="${t}" ${!inStock ? 'disabled' : ''}>
                                            ${t}${!inStock ? ' <small>(Agotado)</small>' : ''}
                                        </button>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    `;
                }

                // 2. Selector de Lado (Derecho / Izquierdo) - se desbloquea tras elegir Tipo si aplica
                if (needLado && tipoReady) {
                    const stepBadge = requiresGuidedSelection ? `<span class="step-badge ${activeLado ? 'done' : 'current'}">Paso ${stepIdx}</span>` : '';
                    stepIdx++;
                    containerHtml += `
                        <div class="variant-section-block" data-step-section="lado" style="${needTipo ? 'margin-top: 8px;' : ''}">
                            <div class="section-header-title">
                                <span>${stepBadge}Lado del Vehículo:</span>
                                <span class="count-badge">${ activeLado ? (activeLado === 'Derecho' ? 'Derecho (RH)' : 'Izquierdo (LH)') : 'Selecciona el lado' }</span>
                            </div>
                            <div class="measures-grid-pills">
                                ${distinctLados.map(l => {
                                    const inStock = hasLadoStock(l);
                                    const label = l === 'Derecho' ? 'Lado Derecho (RH)' : (l === 'Izquierdo' ? 'Lado Izquierdo (LH)' : l);
                                    return `
                                        <button type="button" class="pill-measure pill-lado ${l === activeLado ? 'active' : ''} ${!inStock ? 'pill-out' : ''}" data-lado="${l}" ${!inStock ? 'disabled' : ''}>
                                            ${label}${!inStock ? ' <small>(Agotado)</small>' : ''}
                                        </button>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    `;
                }

                // 3. Selector de Medida del Motor (STD, 0.10, etc.) - se desbloquea tras elegir fases previas
                if (needMedida && ladoReady) {
                    const stepBadge = requiresGuidedSelection ? `<span class="step-badge ${activeMedida ? 'done' : 'current'}">Paso ${stepIdx}</span>` : '';
                    stepIdx++;
                    containerHtml += `
                        <div class="variant-section-block" data-step-section="medida" style="${(needTipo || needLado) ? 'margin-top: 8px;' : ''}">
                            <div class="section-header-title">
                                <span>${stepBadge}Medida del Motor:</span>
                                <span class="count-badge">${ activeMedida ? activeMedida : 'Selecciona la medida' }</span>
                            </div>
                            <div class="measures-grid-pills">
                                ${distinctMedidas.map(m => {
                                    const inStock = hasMedidaStock(m);
                                    return `
                                        <button type="button" class="pill-measure pill-medida ${m === activeMedida ? 'active' : ''} ${!inStock ? 'pill-out' : ''}" data-medida="${m}" ${!inStock ? 'disabled' : ''}>
                                            ${m}${!inStock ? ' <small>(Agotado)</small>' : ''}
                                        </button>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    `;
                }

                // 4. Lista de Marcas Disponibles - se desbloquea cuando las fases anteriores están completas
                if (medidaReady && availablePool.length > 1) {
                    const stepBadge = requiresGuidedSelection ? `<span class="step-badge ${selectedVariant ? 'done' : 'current'}">Paso ${stepIdx}</span>` : '';
                    containerHtml += `
                        <div class="variant-section-block" data-step-section="marca" style="margin-top: 8px;">
                            <div class="section-header-title">
                                <span>${stepBadge}Marcas Disponibles:</span>
                                <span style="font-size: 10px; color: var(--text-muted);">${selectedVariant ? 'Marca seleccionada' : 'Selecciona tu marca para ver el precio'}</span>
                            </div>
                            <div class="brands-grid-cards">
                                ${availablePool.map((v, idx) => {
                                    const isSel = selectedVariant && (v === selectedVariant || (v.id_variante && selectedVariant.id_variante && v.id_variante === selectedVariant.id_variante));
                                    const vPriceBs = calculatePriceBs(v.precio_usd || v.precio_venta_usd, tc);
                                    const displayPrice = vPriceBs > 0 ? formatBs(vPriceBs) : 'Consultar';
                                    const brandName = v.marca || v.brand || 'Estándar';
                                    const stockQty = v.stock !== undefined ? Number(v.stock) : null;
                                    const stockText = stockQty !== null && stockQty > 0 ? `Stock verificado (${stockQty} disp.)` : 'Stock verificado en tienda';
                                    
                                    const vLado = getVariantLado(v);
                                    const vTipo = getVariantTipo(v);
                                    let badgeHtml = '';
                                    if (vLado && needLado) {
                                        const ladoColor = vLado === 'Derecho' ? '#ff6a00' : '#3b82f6';
                                        badgeHtml += `<span style="display:inline-block; font-size:10px; font-weight:700; background:rgba(255,106,0,0.12); color:${ladoColor}; padding:2px 7px; border-radius:5px; margin-left:6px; letter-spacing:0.3px;">${vLado === 'Derecho' ? 'Lado Der. (RH)' : 'Lado Izq. (LH)'}</span>`;
                                    }
                                    if (vTipo && needTipo) {
                                        badgeHtml += `<span style="display:inline-block; font-size:10px; font-weight:700; background:rgba(37,211,102,0.12); color:#25d366; padding:2px 7px; border-radius:5px; margin-left:6px; letter-spacing:0.3px;">${vTipo}</span>`;
                                    }

                                    return `
                                        <div class="brand-option-card ${isSel ? 'selected' : ''}" data-variant-index="${idx}" role="button" tabindex="0">
                                            <div class="brand-card-left">
                                                <div class="custom-radio">
                                                    <div class="custom-radio-inner"></div>
                                                </div>
                                                <div class="brand-info-wrap">
                                                    <div class="brand-title-row">
                                                        <span class="brand-name-bold">${brandName}</span>
                                                        ${badgeHtml}
                                                    </div>
                                                    <div class="brand-stock-indicator">${stockText}</div>
                                                </div>
                                            </div>
                                            <div class="brand-card-right">
                                                <div class="brand-card-price">${displayPrice}</div>
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    `;
                } else if (medidaReady && availablePool.length === 1 && (variants.length > 1 || distinctMedidas.length > 0 || distinctLados.length > 0 || distinctTipos.length > 0)) {
                    const v = availablePool[0];
                    const vPriceBs = calculatePriceBs(v.precio_usd || v.precio_venta_usd, tc);
                    const brandName = v.marca || v.brand || 'Estándar';
                    const stockQty = v.stock !== undefined ? Number(v.stock) : null;
                    const stockText = stockQty !== null && stockQty > 0 ? `Stock verificado (${stockQty} disp.)` : 'Stock verificado en tienda';
                    
                    const vLado = getVariantLado(v);
                    const vTipo = getVariantTipo(v);
                    let badgeHtml = '';
                    if (vLado && needLado) {
                        const ladoColor = vLado === 'Derecho' ? '#ff6a00' : '#3b82f6';
                        badgeHtml += `<span style="display:inline-block; font-size:10px; font-weight:700; background:rgba(255,106,0,0.12); color:${ladoColor}; padding:2px 7px; border-radius:5px; margin-left:6px; letter-spacing:0.3px;">${vLado === 'Derecho' ? 'Lado Der. (RH)' : 'Lado Izq. (LH)'}</span>`;
                    }
                    if (vTipo && needTipo) {
                        badgeHtml += `<span style="display:inline-block; font-size:10px; font-weight:700; background:rgba(37,211,102,0.12); color:#25d366; padding:2px 7px; border-radius:5px; margin-left:6px; letter-spacing:0.3px;">${vTipo}</span>`;
                    }

                    containerHtml += `
                        <div class="variant-section-block" data-step-section="marca" style="margin-top: 8px;">
                            <div class="section-header-title">
                                <span>Marca Disponible:</span>
                            </div>
                            <div class="brands-grid-cards">
                                <div class="brand-option-card selected" style="cursor: default;">
                                    <div class="brand-card-left">
                                        <div class="custom-radio">
                                            <div class="custom-radio-inner"></div>
                                        </div>
                                        <div class="brand-info-wrap">
                                            <div class="brand-title-row">
                                                <span class="brand-name-bold">${brandName}</span>
                                                ${badgeHtml}
                                            </div>
                                            <div class="brand-stock-indicator">${stockText}</div>
                                        </div>
                                    </div>
                                    <div class="brand-card-right">
                                        <div class="brand-card-price">${formatBs(vPriceBs)}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    `;
                }

                lightboxVariantsContainer.innerHTML = containerHtml;

                // Event listeners para píldoras de tipo
                lightboxVariantsContainer.querySelectorAll('.pill-tipo:not([disabled])').forEach(pill => {
                    pill.onclick = (e) => {
                        e.stopPropagation();
                        activeTipo = pill.getAttribute('data-tipo');
                        if (needLado && activeLado && !hasLadoStock(activeLado)) activeLado = null;
                        if (needMedida && activeMedida && !hasMedidaStock(activeMedida)) activeMedida = null;
                        selectedVariant = null;
                        renderLightboxVariants();
                        updateLightboxState();
                    };
                });

                // Event listeners para píldoras de lado
                lightboxVariantsContainer.querySelectorAll('.pill-lado:not([disabled])').forEach(pill => {
                    pill.onclick = (e) => {
                        e.stopPropagation();
                        activeLado = pill.getAttribute('data-lado');
                        if (needMedida && activeMedida && !hasMedidaStock(activeMedida)) activeMedida = null;
                        selectedVariant = null;
                        renderLightboxVariants();
                        updateLightboxState();
                    };
                });

                // Event listeners para píldoras de medida
                lightboxVariantsContainer.querySelectorAll('.pill-medida:not([disabled])').forEach(pill => {
                    pill.onclick = (e) => {
                        e.stopPropagation();
                        activeMedida = pill.getAttribute('data-medida');
                        selectedVariant = null;
                        renderLightboxVariants();
                        updateLightboxState();
                    };
                });

                // Event listeners para marcas
                lightboxVariantsContainer.querySelectorAll('.brand-option-card[data-variant-index]').forEach(card => {
                    card.onclick = (e) => {
                        e.stopPropagation();
                        const idx = parseInt(card.getAttribute('data-variant-index'), 10);
                        if (!isNaN(idx) && availablePool[idx]) {
                            selectedVariant = availablePool[idx];
                            renderLightboxVariants();
                            updateLightboxState();
                        }
                    };
                });
            }

            function updateLightboxState() {
                const isCombo = isPromoKitOrCombo(product);
                const isOutOfStock = !isCombo && (product.is_out_of_stock || 
                                    (product.total_stock !== undefined && product.total_stock !== null && product.total_stock <= 0) ||
                                    (variants.length === 0) ||
                                    (allAvailableVariants.length === 0));
                const pendingStep = (!isCombo && !isOutOfStock && requiresGuidedSelection && !selectedVariant) ? getPendingStepInfo() : null;

                if (lightboxPriceBox && lightboxPriceVal && lightboxStockBadge) {
                    lightboxPriceBox.style.display = 'flex';
                    lightboxPriceVal.classList.remove('price-pending-prompt');
                    if (isCombo) {
                        lightboxPriceVal.innerText = 'Combo Armable';
                        lightboxPriceVal.style.color = '#ff914d';
                        if (lightboxCurrencySymbol) lightboxCurrencySymbol.style.display = 'none';
                        lightboxStockBadge.innerHTML = '<svg viewBox="0 0 24 24" class="badge-icon" fill="currentColor"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg> <span>Kit promocional • Combo configurable a tu medida</span>';
                        lightboxStockBadge.style.display = 'inline-flex';
                        lightboxStockBadge.style.color = '#ff914d';
                        if (lightboxStockStatusPill) {
                            lightboxStockStatusPill.className = 'status-badge status-combo';
                        }
                        if (lightboxStockPillText) {
                            lightboxStockPillText.innerText = 'Combo Armable';
                        }
                    } else if (isOutOfStock) {
                        lightboxPriceVal.innerText = 'Agotado';
                        lightboxPriceVal.style.color = '#ff4d4f';
                        if (lightboxCurrencySymbol) lightboxCurrencySymbol.style.display = 'none';
                        lightboxStockBadge.style.display = 'none';
                        if (lightboxStockStatusPill) {
                            lightboxStockStatusPill.className = 'status-badge status-out';
                        }
                        if (lightboxStockPillText) {
                            lightboxStockPillText.innerText = 'Agotado';
                        }
                    } else if (pendingStep) {
                        lightboxPriceVal.innerText = 'Selecciona tus opciones ↓';
                        lightboxPriceVal.classList.add('price-pending-prompt');
                        lightboxPriceVal.style.color = '#ff914d';
                        if (lightboxCurrencySymbol) lightboxCurrencySymbol.style.display = 'none';
                        lightboxStockBadge.innerHTML = `<svg viewBox="0 0 24 24" class="badge-icon" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg> <span>Paso ${pendingStep.stepNum}: Selecciona ${pendingStep.label} abajo para verificar existencia y ver tu precio</span>`;
                        lightboxStockBadge.style.display = 'inline-flex';
                        lightboxStockBadge.style.color = '#ff914d';
                        if (lightboxStockStatusPill) {
                            lightboxStockStatusPill.className = 'status-badge';
                        }
                        if (lightboxStockPillText) {
                            lightboxStockPillText.innerText = 'En Stock';
                        }
                    } else {
                        const targetPriceUsd = selectedVariant ? (selectedVariant.precio_usd || selectedVariant.precio_venta_usd) : 0;
                        const priceBs = calculatePriceBs(targetPriceUsd, tc);
                        if (priceBs > 0) {
                            const formatted = formatBs(priceBs);
                            const cleanNum = formatted.replace(/^Bs\.\s*/, '');
                            lightboxPriceVal.innerText = cleanNum;
                            if (lightboxCurrencySymbol) lightboxCurrencySymbol.style.display = 'inline';
                        } else {
                            lightboxPriceVal.innerText = 'Consultar';
                            if (lightboxCurrencySymbol) lightboxCurrencySymbol.style.display = 'none';
                        }
                        lightboxPriceVal.style.color = '#ffffff';
                        lightboxStockBadge.innerHTML = '<svg viewBox="0 0 24 24" class="badge-icon"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg> <span>Disponible en tienda física (Boleíta Sur)</span>';
                        lightboxStockBadge.style.display = 'inline-flex';
                        lightboxStockBadge.style.color = '#25d366';
                        if (lightboxStockStatusPill) {
                            lightboxStockStatusPill.className = 'status-badge';
                        }
                        if (lightboxStockPillText) {
                            lightboxStockPillText.innerText = 'En Stock';
                        }
                    }
                }

                const lightboxAddBtnEl = document.getElementById('lightboxAddBtn');
                const actionSpan = lightboxActionBtn ? lightboxActionBtn.querySelector('span') : null;
                if (pendingStep) {
                    if (lightboxActionBtn) {
                        lightboxActionBtn.classList.add('btn-pending-selection');
                        lightboxActionBtn.href = '#';
                        if (actionSpan) actionSpan.innerText = pendingStep.shortBtn;
                    }
                    if (lightboxAddBtnEl) {
                        lightboxAddBtnEl.classList.add('btn-pending-selection');
                    }
                    window.currentSelectedVariant = null;
                    window.__lbBaseWaMsg = '';
                    window.__lbPriceBs = 0;
                    return;
                } else {
                    if (lightboxActionBtn) {
                        lightboxActionBtn.classList.remove('btn-pending-selection');
                    }
                    if (lightboxAddBtnEl) {
                        lightboxAddBtnEl.classList.remove('btn-pending-selection');
                    }
                }

                // Generar mensaje de WhatsApp
                const cardUrl = `${window.location.origin}${window.location.pathname}?producto=${product.slug || productId}`;
                const brandPart = selectedVariant && (selectedVariant.marca || selectedVariant.brand) ? `Marca: *${selectedVariant.marca || selectedVariant.brand}*` : '';
                const ladoVal = selectedVariant ? getVariantLado(selectedVariant) : '';
                const ladoPart = ladoVal ? `Lado: *${ladoVal}*` : '';
                const tipoVal = selectedVariant ? getVariantTipo(selectedVariant) : '';
                const tipoPart = tipoVal ? `Tipo: *${tipoVal}*` : '';
                const medidaVal = selectedVariant ? getVariantMedida(selectedVariant) : '';
                const medidaPart = medidaVal ? `Medida: *${medidaVal}*` : '';
                const variantDetails = [brandPart, ladoPart, tipoPart, medidaPart].filter(Boolean).join(', ');
                const variantText = variantDetails ? ` (${variantDetails})` : '';

                let waMsgText = '';
                let currentPriceBs = 0;
                let lbActionLabel = 'Consultar por WhatsApp';
                if (isCombo) {
                    lbActionLabel = 'Armar Combo por WhatsApp';
                    waMsgText = `¡Hola! Me gustaría armar el combo promocional de: *${product.description}* (Categoría: *${product.category}*).\n¿Qué marcas y repuestos tienen disponibles para armarlo a mi medida?\nEnlace: ${cardUrl}`;
                } else if (isOutOfStock) {
                    lbActionLabel = 'Consultar por WhatsApp';
                    waMsgText = `¡Hola! Me interesa consultar por el repuesto: *${product.description}* (Categoría: *${product.category}*)${variantText}.\nVeo que figura agotado, ¿tienen fecha estimada de llegada o algún equivalente?\nEnlace: ${cardUrl}`;
                } else {
                    const targetPriceUsd = selectedVariant ? (selectedVariant.precio_usd || selectedVariant.precio_venta_usd) : 0;
                    const priceBs = calculatePriceBs(targetPriceUsd, tc);
                    currentPriceBs = priceBs;
                    const priceFormatted = priceBs > 0 ? `\nPrecio: *${formatBs(priceBs)}*` : '';
                    lbActionLabel = priceBs > 0 ? 'Pedir por WhatsApp' : 'Consultar por WhatsApp';
                    waMsgText = priceBs > 0
                        ? `¡Hola! Quiero pedir el repuesto: *${product.description}* (Categoría: *${product.category}*)${variantText}.${priceFormatted}\n¿Me confirman disponibilidad?\nEnlace: ${cardUrl}`
                        : `¡Hola! Estoy interesado en el repuesto: *${product.description}* (Categoría: *${product.category}*)${variantText}.\n¿Tienen disponibilidad y precio?\nEnlace: ${cardUrl}`;
                }
                if (lightboxActionBtn && actionSpan) {
                    actionSpan.innerText = lbActionLabel;
                }

                window.__lbBaseWaMsg = waMsgText;
                window.__lbPriceBs = currentPriceBs;
                window.__refreshLightboxWaHref();
                window.currentSelectedVariant = selectedVariant;
            }

            renderLightboxVariants();
            updateLightboxState();

            lightboxActionBtn.onclick = (e) => {
                if (!isPromoKitOrCombo(product) && requiresGuidedSelection && !window.currentSelectedVariant && allAvailableVariants.length > 0) {
                    e.preventDefault();
                    highlightPendingStep();
                    return false;
                }
                if (window.TPHDelivery && typeof window.TPHDelivery.validate === 'function') {
                    const check = window.TPHDelivery.validate('lightbox');
                    if (!check.valid) {
                        e.preventDefault();
                        return false;
                    }
                }
                if (typeof window.__refreshLightboxWaHref === 'function') {
                    window.__refreshLightboxWaHref();
                }
                trackEvent('consultar_producto_whatsapp', {
                    item_id: product.id,
                    nombre_producto: product.description,
                    categoria: product.category,
                    origen: 'catalogo_lightbox'
                });
                incrementInteractionCount();
            };
            
            // Rastrear evento en GA4
            trackEvent('ver_detalle_producto', {
                item_id: product.id,
                item_name: product.description,
                item_category: product.category,
                image_path: product.image_path,
                origen: 'catalogo_page'
            });

            // Asignar evento al botón de agregar en el lightbox
            const lightboxAddBtn = document.getElementById('lightboxAddBtn');
            if (lightboxAddBtn) {
                lightboxAddBtn.onclick = (e) => {
                    if (!isPromoKitOrCombo(product) && requiresGuidedSelection && !window.currentSelectedVariant && allAvailableVariants.length > 0) {
                        e.preventDefault();
                        highlightPendingStep();
                        return;
                    }
                    addToCart(productId, window.currentSelectedVariant);
                };
            }

            // Asignar evento al botón de compartir en el lightbox
            const lightboxShareBtn = document.getElementById('lightboxShareBtn');
            const lightboxShareText = document.getElementById('lightboxShareText');
            if (lightboxShareBtn && lightboxShareText) {
                lightboxShareBtn.onclick = () => {
                    const shareUrl = `${window.location.origin}/p/${product.slug || product.id}`;
                    trackEvent('compartir_producto', { item_id: product.id, origen: 'catalogo_lightbox' });
                    navigator.clipboard.writeText(shareUrl).then(() => {
                        const originalText = lightboxShareText.innerText;
                        lightboxShareText.innerText = '¡Copiado!';
                        lightboxShareBtn.style.color = '#fff';
                        lightboxShareBtn.style.background = 'var(--accent-orange)';
                        lightboxShareBtn.style.borderColor = 'var(--accent-orange)';
                        setTimeout(() => {
                            lightboxShareText.innerText = originalText;
                            lightboxShareBtn.style.color = 'var(--text-secondary)';
                            lightboxShareBtn.style.background = 'rgba(255, 255, 255, 0.03)';
                            lightboxShareBtn.style.borderColor = 'rgba(255, 255, 255, 0.08)';
                        }, 2000);
                    }).catch(err => {
                        console.error('Error al copiar enlace: ', err);
                        alert('No se pudo copiar el enlace. La URL es: ' + shareUrl);
                    });
                };
            }

            lightbox.classList.add('active');
            document.body.style.overflow = 'hidden';
        }

        function matchesVehicleFilter(product, filter) {
            if (filter === 'ALL') return true;
            
            const desc = normalizeText(product.description);
            const keywords = (product.keywords || []).map(k => normalizeText(k));
            
            if (filter === 'CARIBE') {
                return desc.includes('caribe') || keywords.includes('caribe');
            }
            if (filter === 'LUV') {
                const isDMax = desc.includes('d-max') || desc.includes('dmax') || keywords.includes('d-max') || keywords.includes('dmax');
                const isLuv = desc.includes('luv') || keywords.includes('luv');
                return isLuv && !isDMax;
            }
            if (filter === 'D-MAX') {
                return desc.includes('d-max') || desc.includes('dmax') || keywords.includes('d-max') || keywords.includes('dmax');
            }
            if (filter === 'TROOPER') {
                return desc.includes('trooper') || keywords.includes('trooper');
            }
            if (filter === 'RODEO') {
                return desc.includes('rodeo') || keywords.includes('rodeo');
            }
            return true;
        }

        window.selectVehicleFilter = function(filter) {
            activeVehicle = filter;
            
            trackEvent('filtrar_vehiculo', {
                vehicle_name: filter,
                origen: 'catalogo_page'
            });

            
            // Actualizar clases activas en los botones de vehículos
            document.querySelectorAll('.vehicle-card').forEach(card => {
                card.classList.remove('active');
            });
            const filterId = `vehicle-${filter.toLowerCase().replace('-', '')}`;
            const activeCard = document.getElementById(filterId);
            if (activeCard) activeCard.classList.add('active');
            
            // Re-renderizar categorías y el contenido
            renderCategories();
            
            if (activeView === 'PHOTOS') {
                renderProducts();
            } else {
                renderFolders();
            }

            syncStateToURL(false);
        };

        // Elementos del DOM
        const searchInput = document.getElementById('searchInput');
        const categoriesScroll = document.getElementById('categoriesScroll');
        const productsGrid = document.getElementById('productsGrid');
        const foldersGrid = document.getElementById('foldersGrid');
        const categoriesScrollContainer = document.getElementById('categoriesScrollContainer');
        const btnViewPhotos = document.getElementById('btnViewPhotos');
        const btnViewFolders = document.getElementById('btnViewFolders');
        const emptyState = document.getElementById('emptyState');
        const lightbox = document.getElementById('lightbox');
        const lightboxClose = document.getElementById('lightboxClose');
        const lightboxImg = document.getElementById('lightboxImg');
        const lightboxBadge = document.getElementById('lightboxBadge');
        const lightboxDesc = document.getElementById('lightboxDesc');
        const lightboxActionBtn = document.getElementById('lightboxActionBtn');
        const fabWhatsapp = document.getElementById('fabWhatsapp');

        // Inicialización
        document.addEventListener('DOMContentLoaded', () => {
            fetchProducts();
            setupEventListeners();
            initFeedbackModal();
        });

        // Carga de Datos desde products.js (cargado como script global PRODUCTS_DATA)
        async function fetchProducts() {
            try {
                if (typeof PRODUCTS_DATA === 'undefined') {
                    throw new Error('PRODUCTS_DATA no está definido.');
                }
                const data = PRODUCTS_DATA;
                window.PRODUCTS_DATA = PRODUCTS_DATA;
                
                // Actualizar configuración
                productsData = data.products || [];
                WHATSAPP_NUMBER = deobfuscate(data.whatsapp_number) || WHATSAPP_NUMBER;
                
                // Mostrar logo personalizado si existe (ya inicializado por script inline)
                if (data.use_custom_logo) {
                    const logoImg = document.getElementById('logoImage');
                    if (logoImg) {
                        logoImg.src = data.use_custom_logo;
                        logoImg.style.display = 'block';
                    }
                }
                
                // Renderizar redes sociales y contacto (Opción A)
                renderSocialLinks(data);

                // Configurar FAB General de WhatsApp (solo href de respaldo; el click abre la lista de pedido)
                const generalMsg = encodeURIComponent(`¡Hola! Vengo desde el catálogo online y me gustaría hacer una consulta.`);
                fabWhatsapp.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${generalMsg}`;

                // Registrar visita de página
                trackEvent('page_view');

                // Mostrar contenedor de filtro de vehículos
                const vehicleFilterContainer = document.getElementById('vehicleFilterContainer');
                if (vehicleFilterContainer) {
                    vehicleFilterContainer.style.display = 'block';
                }

                // Presets de precio dinámicos basados en la tasa del día
                renderDynamicPricePresets();

                // Reconstruir estado inicial desde la URL
                parseURLState();

                // Inicializar Carrito desde localStorage
                initCart();

                // Inicializar Carrusel de Destacados
                initFeaturedCarousel();

                // Ventana flotante de promociones seleccionadas desde el programa base
                initPromoWelcomeModal();
            } catch (error) {
                console.error('Error al inicializar el catálogo:', error);
                productsGrid.innerHTML = `
                    <div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--accent-orange)">
                        <p style="font-weight: 700; font-size: 18px;">Error al cargar el catálogo de productos</p>
                        <p style="font-size: 14px; margin-top: 8px; color: var(--text-secondary)">Asegúrate de haber ejecutado el script de sincronización local.</p>
                    </div>
                `;
            }
        }

        // Ventana flotante de promociones de inicio (solo productos disponibles marcados con promo_modal)
        function initPromoWelcomeModal() {
            const overlay = document.getElementById('promoModalOverlay');
            const card = document.getElementById('promoModalCard');
            const track = document.getElementById('promoModalTrack');
            const viewport = document.getElementById('promoModalViewport');
            const prevBtn = document.getElementById('promoModalPrev');
            const nextBtn = document.getElementById('promoModalNext');
            const dotsWrap = document.getElementById('promoModalDots');
            const closeBtn = document.getElementById('promoModalClose');
            if (!overlay || !card || !track || !viewport || window.defaultVehicleFilter) return;

            const promoItems = productsData.filter(p => {
                if (!p.promo_modal || !p.image_path) return false;
                const info = getProductPriceInfo(p);
                return !info.isAgotado;
            });
            if (promoItems.length === 0) return;

            const campaignSig = promoItems.map(p => p.id).sort().join(',');
            try {
                if (localStorage.getItem('aph_promo_seen_sig') === campaignSig) return;
            } catch (e) {}

            const markSeen = () => {
                try { localStorage.setItem('aph_promo_seen_sig', campaignSig); } catch (e) {}
            };

            card.classList.toggle('single-item', promoItems.length === 1);
            track.innerHTML = promoItems.map(p => {
                const info = getProductPriceInfo(p);
                const priceHtml = info.priceText && info.priceText !== 'Agotado'
                    ? `<div class="promo-modal-price">${info.priceText}</div>` : '';
                const detailUrl = `/p/${p.slug || p.id}`;
                const promoWaLabel = info.isPromoCombo
                    ? 'Armar'
                    : (info.isAgotado || !info.priceText ? 'Consultar' : 'Pedir');
                const waPromoText = info.priceText && !info.isPromoCombo && !info.isAgotado
                    ? `¡Hola TODO PARTES HORIZONTE! Quiero pedir *${p.description}* (${info.priceText}). ¿Me confirman disponibilidad?`
                    : `¡Hola TODO PARTES HORIZONTE! Vi *${p.description}* en sus recomendados${info.priceText ? ` (${info.priceText})` : ''}. ¿Tienen disponibilidad?`;
                const waPromoUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waPromoText)}`;
                return `
                    <div class="promo-modal-slide">
                        <div class="promo-modal-img-wrap">
                            <img src="${p.image_path}" alt="${p.description}" class="promo-modal-img" loading="eager">
                        </div>
                        <div class="promo-modal-body">
                            <span class="promo-modal-cat">${p.category || 'Repuesto'}</span>
                            <div class="promo-modal-name" title="${p.description}">${p.description}</div>
                            ${priceHtml}
                            <div class="promo-modal-actions">
                                <a href="${waPromoUrl}" target="_blank" rel="noopener noreferrer" class="promo-modal-wa-btn" data-pid="${p.id}" data-pname="${(p.description || '').replace(/"/g, '&quot;')}" data-pcat="${(p.category || '').replace(/"/g, '&quot;')}">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                                    <span>${promoWaLabel}</span>
                                </a>
                                <a href="${detailUrl}" class="promo-modal-btn-more">Ver ficha</a>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            track.querySelectorAll('.promo-modal-btn-more').forEach(btn => {
                btn.addEventListener('click', markSeen);
            });
            track.querySelectorAll('.promo-modal-wa-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    markSeen();
                    trackEvent('consultar_producto_whatsapp', {
                        item_id: btn.dataset.pid || '',
                        nombre_producto: btn.dataset.pname || '',
                        categoria: btn.dataset.pcat || '',
                        origen: 'promo_modal'
                    });
                });
            });

            let page = 0;
            let autoTimer = null;
            const getPerPage = () => (window.innerWidth <= 640 || promoItems.length === 1) ? 1 : 2;
            const getTotalPages = () => Math.max(1, Math.ceil(promoItems.length / getPerPage()));
            const update = () => {
                const perPage = getPerPage();
                const totalPages = getTotalPages();
                if (page >= totalPages) page = totalPages - 1;
                const slide = track.querySelector('.promo-modal-slide');
                const gap = 14;
                const stepPx = slide ? (slide.getBoundingClientRect().width + gap) * perPage : 0;
                const maxOffset = Math.max(0, track.scrollWidth - viewport.clientWidth);
                track.style.transform = `translateX(-${Math.min(page * stepPx, maxOffset)}px)`;

                const showNav = totalPages > 1;
                if (prevBtn) { prevBtn.style.display = showNav ? 'inline-flex' : 'none'; prevBtn.disabled = page === 0; }
                if (nextBtn) { nextBtn.style.display = showNav ? 'inline-flex' : 'none'; nextBtn.disabled = page >= totalPages - 1; }
                if (dotsWrap) {
                    dotsWrap.style.display = showNav ? 'flex' : 'none';
                    dotsWrap.innerHTML = showNav ? Array.from({ length: totalPages }, (_, i) =>
                        `<button type="button" class="promo-modal-dot ${i === page ? 'active' : ''}" aria-label="Página ${i + 1}" data-p="${i}"></button>`
                    ).join('') : '';
                    dotsWrap.querySelectorAll('.promo-modal-dot').forEach(d => {
                        d.onclick = () => { page = Number(d.dataset.p); update(); startAuto(); };
                    });
                }
            };

            const stopAuto = () => {
                if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
            };
            const startAuto = () => {
                stopAuto();
                if (getTotalPages() <= 1) return;
                autoTimer = setInterval(() => {
                    page = (page + 1) % getTotalPages();
                    update();
                }, 4500);
            };

            if (prevBtn) prevBtn.onclick = () => { if (page > 0) { page--; update(); startAuto(); } };
            if (nextBtn) nextBtn.onclick = () => {
                if (page < getTotalPages() - 1) { page++; update(); startAuto(); }
            };

            let touchStartX = 0;
            viewport.addEventListener('touchstart', e => { stopAuto(); touchStartX = e.changedTouches[0].screenX; }, { passive: true });
            viewport.addEventListener('touchend', e => {
                const dx = e.changedTouches[0].screenX - touchStartX;
                if (dx < -40 && nextBtn && !nextBtn.disabled) nextBtn.click();
                else if (dx > 40 && prevBtn && !prevBtn.disabled) prevBtn.click();
                else startAuto();
            }, { passive: true });
            card.addEventListener('mouseenter', stopAuto);
            card.addEventListener('mouseleave', startAuto);

            const closeModal = () => {
                stopAuto();
                markSeen();
                overlay.style.display = 'none';
                document.removeEventListener('keydown', onEsc);
                window.removeEventListener('resize', update);
            };
            const onEsc = e => { if (e.key === 'Escape') closeModal(); };
            if (closeBtn) closeBtn.onclick = closeModal;
            overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });
            document.addEventListener('keydown', onEsc);
            window.addEventListener('resize', update);

            overlay.style.display = 'flex';
            requestAnimationFrame(() => { update(); startAuto(); });
        }

        // Lógica del Carrusel de Repuestos Destacados
        function initFeaturedCarousel() {
            const track = document.getElementById('carouselTrack');
            const section = document.getElementById('featuredCarouselSection');
            if (!track || !section) return;

            // Filtrar productos disponibles que tengan imagen válida
            const validProducts = productsData.filter(p => {
                if (!p.image_path || p.image_path.includes('logo.png')) return false;
                const info = getProductPriceInfo(p);
                return !info.isAgotado;
            });
            if (validProducts.length < 5) return;

            // Seleccionar 10 productos en móvil y 15 en escritorio/tablet
            const isMobile = window.innerWidth <= 576;
            const targetCount = isMobile ? 10 : 15;
            const carouselProducts = [];
            const tempProducts = [...validProducts];
            const maxItems = Math.min(targetCount, tempProducts.length);
            
            for (let i = 0; i < maxItems; i++) {
                const randIndex = Math.floor(Math.random() * tempProducts.length);
                carouselProducts.push(tempProducts.splice(randIndex, 1)[0]);
            }

            // Renderizar items
            let html = '';
            carouselProducts.forEach(p => {
                const info = getProductPriceInfo(p);
                const priceHtml = info.priceText ? `<div class="carousel-item-price">${info.priceText}</div>` : '';
                html += `
                    <div class="carousel-item" onclick="openLightbox('${p.id}')">
                        <div class="carousel-item-img-wrapper">
                            <img src="${p.image_path}" alt="${p.description}" class="carousel-item-img" width="240" height="300" loading="lazy" decoding="async" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src.split('?')[0]+'?v='+Date.now();}">
                        </div>
                        <div class="carousel-item-info">
                            <span class="carousel-item-category">${p.category}</span>
                            <div class="carousel-item-title" title="${p.description}">${p.description}</div>
                            ${priceHtml}
                        </div>
                    </div>
                `;
            });
            track.innerHTML = html;
            
            // Lógica de visibilidad inteligente
            checkCarouselVisibility();

            // Navegación
            const prevBtn = document.getElementById('carouselPrevBtn');
            const nextBtn = document.getElementById('carouselNextBtn');
            const indicatorsContainer = document.getElementById('carouselIndicators');
            
            let currentIndex = 0;
            
            function getItemsPerPage() {
                const width = window.innerWidth;
                if (width <= 576) return 1;
                if (width <= 992) return 3;
                return 5;
            }

            const totalItems = carouselProducts.length;
            
            function updateCarousel() {
                const itemsPerPage = getItemsPerPage();
                const maxIndex = totalItems - itemsPerPage;
                if (currentIndex > maxIndex) currentIndex = maxIndex;
                if (currentIndex < 0) currentIndex = 0;

                const itemWidth = track.firstElementChild ? track.firstElementChild.getBoundingClientRect().width : 0;
                const gap = parseInt(window.getComputedStyle(track).gap) || 16;
                const offset = currentIndex * (itemWidth + gap);
                
                track.style.transform = `translateX(-${offset}px)`;
                updateIndicators(itemsPerPage);
            }

            function updateIndicators(itemsPerPage) {
                if (!indicatorsContainer) return;
                indicatorsContainer.innerHTML = '';
                
                const totalPages = Math.ceil(totalItems / itemsPerPage);
                const currentPage = Math.floor(currentIndex / itemsPerPage);

                for (let i = 0; i < totalPages; i++) {
                    const dot = document.createElement('div');
                    dot.className = `carousel-dot ${i === currentPage ? 'active' : ''}`;
                    dot.addEventListener('click', () => {
                        currentIndex = i * itemsPerPage;
                        updateCarousel();
                    });
                    indicatorsContainer.appendChild(dot);
                }
            }

            prevBtn.addEventListener('click', () => {
                const itemsPerPage = getItemsPerPage();
                const maxIndex = totalItems - itemsPerPage;
                
                if (currentIndex <= 0) {
                    currentIndex = maxIndex;
                } else {
                    currentIndex -= itemsPerPage;
                    if (currentIndex < 0) {
                        currentIndex = 0;
                    }
                }
                updateCarousel();
                resetAutoplay();
            });

            nextBtn.addEventListener('click', () => {
                const itemsPerPage = getItemsPerPage();
                const maxIndex = totalItems - itemsPerPage;
                
                if (currentIndex >= maxIndex) {
                    currentIndex = 0;
                } else {
                    currentIndex += itemsPerPage;
                    if (currentIndex > maxIndex) {
                        currentIndex = maxIndex;
                    }
                }
                updateCarousel();
                resetAutoplay();
            });

            let resizeTimeout;
            window.addEventListener('resize', () => {
                clearTimeout(resizeTimeout);
                resizeTimeout = setTimeout(updateCarousel, 100);
            });

            // Autoplay cada 4 segundos
            let autoplayInterval = setInterval(() => {
                const itemsPerPage = getItemsPerPage();
                const maxIndex = totalItems - itemsPerPage;
                currentIndex += 1;
                if (currentIndex > maxIndex) {
                    currentIndex = 0;
                }
                updateCarousel();
            }, 4000);

            function resetAutoplay() {
                clearInterval(autoplayInterval);
                autoplayInterval = setInterval(() => {
                    const itemsPerPage = getItemsPerPage();
                    const maxIndex = totalItems - itemsPerPage;
                    currentIndex += 1;
                    if (currentIndex > maxIndex) {
                        currentIndex = 0;
                    }
                    updateCarousel();
                }, 4000);
            }

            setTimeout(updateCarousel, 300);
        }

        // Función para ocultar el carrusel cuando hay filtros/búsqueda activa
        function checkCarouselVisibility() {
            const section = document.getElementById('featuredCarouselSection');
            if (!section) return;
            
            const hasActiveFilter = (activeCategory && activeCategory !== 'ALL') || (searchQuery && searchQuery.trim() !== '');
            if (hasActiveFilter) {
                section.style.display = 'none';
            } else {
                section.style.display = 'block';
            }
        }

        // Renderizado de Categorías
        function renderCategories() {
            // Filtrar productos por vehículo activo, stock y buscador para obtener los conteos reales de categorías
            const vehicleFiltered = productsData.filter(product => {
                const matchesVehicle = matchesVehicleFilter(product, activeVehicle);
                let matchesStock = true;
                const isCombo = isPromoKitOrCombo(product);
                if (filterStock === 'IN_STOCK') {
                    matchesStock = isCombo || (!product.is_out_of_stock && (Number(product.total_stock) > 0));
                } else if (filterStock === 'OUT_OF_STOCK') {
                    matchesStock = !isCombo && (product.is_out_of_stock || (Number(product.total_stock) <= 0));
                }
                let matchesSearch = true;
                if (searchQuery.trim() !== '') {
                    const normalizedQuery = normalizeText(searchQuery);
                    const terms = normalizedQuery.split(/\s+/).filter(t => t.length > 0);
                    matchesSearch = terms.every(term => {
                        const inDesc = normalizeText(product.description).includes(term);
                        const inCat = normalizeText(product.category).includes(term);
                        const inOem = normalizeText(product.oem).includes(term);
                        const inKeywords = (product.keywords || []).some(k => normalizeText(k).includes(term));
                        return inDesc || inCat || inOem || inKeywords;
                    });
                }
                return matchesVehicle && matchesStock && matchesSearch;
            });

            // Contar productos por categoría
            const counts = {};
            vehicleFiltered.forEach(p => {
                counts[p.category] = (counts[p.category] || 0) + 1;
            });


            // Generar HTML de categorías
            let html = `
                <button class="category-pill ${activeCategory === 'ALL' ? 'active' : ''}" data-category="ALL" id="cat-all">
                    Ver Todo <span>${vehicleFiltered.length}</span>
                </button>
            `;

            // Ordenar categorías alfabéticamente
            const categories = Object.keys(counts).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
            
            categories.forEach(cat => {
                html += `
                    <button class="category-pill ${activeCategory === cat ? 'active' : ''}" data-category="${cat}" id="cat-${cat.replace(/\s+/g, '-')}">
                        ${cat} <span>${counts[cat]}</span>
                    </button>
                `;
            });

            categoriesScroll.innerHTML = html;

            // Registrar eventos de clic para los filtros
            document.querySelectorAll('.category-pill').forEach(pill => {
                pill.addEventListener('click', (e) => {
                    document.querySelectorAll('.category-pill').forEach(p => p.classList.remove('active'));
                    const selectedPill = e.currentTarget;
                    selectedPill.classList.add('active');
                    
                    activeCategory = selectedPill.getAttribute('data-category');
                    
                    trackEvent('filtrar_categoria', {
                        category_name: activeCategory,
                        origen: 'catalogo_page'
                    });

                    // Increment feedback interaction
                    incrementInteractionCount();

                    renderProducts();
                    
                    // Desplazar pill seleccionada al centro en móviles
                    selectedPill.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                    
                    syncStateToURL(false);
                    window.scrollTo({ top: 0, behavior: 'instant' });
                });
            });
        }

        // Funciones de gestión de filtros (Precio, Stock, Disponibilidad)
        function updateFilterUI() {
            let activeFiltersCount = 0;
            if (filterStock !== 'IN_STOCK') activeFiltersCount++;
            if (filterPriceMin !== null || filterPriceMax !== null) activeFiltersCount++;
            if (filterSort !== 'DEFAULT') activeFiltersCount++;

            const btnToggleFilters = document.getElementById('btnToggleFilters');
            const activeFiltersBadge = document.getElementById('activeFiltersBadge');
            if (btnToggleFilters && activeFiltersBadge) {
                if (activeFiltersCount > 0) {
                    btnToggleFilters.classList.add('has-filters');
                    activeFiltersBadge.innerText = activeFiltersCount;
                    activeFiltersBadge.style.display = 'inline-flex';
                } else {
                    btnToggleFilters.classList.remove('has-filters');
                    activeFiltersBadge.style.display = 'none';
                }
            }

            const quickInStockBtn = document.getElementById('quickFilterInStock');
            if (quickInStockBtn) {
                if (filterStock === 'IN_STOCK') {
                    quickInStockBtn.classList.add('active');
                } else {
                    quickInStockBtn.classList.remove('active');
                }
            }

            const sortSelect = document.getElementById('sortSelect');
            if (sortSelect && sortSelect.value !== filterSort) {
                sortSelect.value = filterSort;
            }

            const stockRadios = document.querySelectorAll('input[name="filterStockRadio"]');
            stockRadios.forEach(r => {
                r.checked = (r.value === filterStock);
            });

            const sortRadios = document.querySelectorAll('input[name="filterSortRadio"]');
            sortRadios.forEach(r => {
                r.checked = (r.value === filterSort);
            });

            const btnClearAll = document.getElementById('btnClearAllFilters');
            if (btnClearAll) {
                const hasNonDefaultStock = (filterStock !== 'IN_STOCK');
                const hasPrice = (filterPriceMin !== null || filterPriceMax !== null);
                const hasSort = (filterSort !== 'DEFAULT');
                const hasSearch = (searchQuery && searchQuery.trim() !== '');
                btnClearAll.style.display = (hasNonDefaultStock || hasPrice || hasSort || hasSearch) ? 'inline-flex' : 'none';
            }

            const filterCountDisplay = document.getElementById('filterCountDisplay');
            if (filterCountDisplay) {
                if (activeView === 'FOLDERS') {
                    const totalCount = productsData.filter(p => {
                        const matchesVehicle = matchesVehicleFilter(p, activeVehicle);
                        const isCombo = isPromoKitOrCombo(p);
                        let matchesStock = true;
                        if (filterStock === 'IN_STOCK') {
                            matchesStock = isCombo || (!p.is_out_of_stock && (Number(p.total_stock) > 0));
                        } else if (filterStock === 'OUT_OF_STOCK') {
                            matchesStock = !isCombo && (p.is_out_of_stock || (Number(p.total_stock) <= 0));
                        }
                        return matchesVehicle && matchesStock;
                    }).length;
                    filterCountDisplay.innerHTML = `Mostrando <strong>${totalCount}</strong> repuestos en categorías`;
                } else {
                    const count = currentFilteredProducts.length;
                    const label = count === 1 ? 'repuesto' : 'repuestos';
                    const stockLabel = filterStock === 'IN_STOCK' ? ' disponibles' : '';
                    filterCountDisplay.innerHTML = `Mostrando <strong>${count}</strong> ${label}${stockLabel}`;
                }
            }
        }

        function toggleFiltersPanel(forceState) {
            const panel = document.getElementById('filtersPanel');
            const btn = document.getElementById('btnToggleFilters');
            if (!panel) return;

            const shouldOpen = typeof forceState === 'boolean' ? forceState : (panel.style.display === 'none' || !panel.style.display);
            isFiltersPanelOpen = shouldOpen;

            if (shouldOpen) {
                panel.style.display = 'block';
                if (btn) {
                    btn.classList.add('active');
                    btn.setAttribute('aria-expanded', 'true');
                }
            } else {
                panel.style.display = 'none';
                if (btn) {
                    btn.classList.remove('active');
                    btn.setAttribute('aria-expanded', 'false');
                }
            }
        }

        function activateProductFilterMode() {
            if (activeView === 'FOLDERS') {
                activeView = 'PHOTOS';
                const btnPhotos = document.getElementById('btnViewPhotos');
                const btnFolders = document.getElementById('btnViewFolders');
                const pGrid = document.getElementById('productsGrid');
                const fGrid = document.getElementById('foldersGrid');
                const navBack = document.getElementById('navBackContainer');
                const viewTitle = document.getElementById('currentViewTitle');
                if (btnPhotos) btnPhotos.classList.add('active');
                if (btnFolders) btnFolders.classList.remove('active');
                if (categoriesScrollContainer) categoriesScrollContainer.style.display = (searchQuery && searchQuery.trim() !== '') ? 'none' : 'block';
                if (pGrid) pGrid.style.display = 'grid';
                if (fGrid) fGrid.style.display = 'none';
                if (navBack) navBack.style.display = (activeCategory !== 'ALL' || (searchQuery && searchQuery.trim() !== '')) ? 'flex' : 'none';
                if (viewTitle) viewTitle.innerText = activeCategory === 'ALL' ? 'Catálogo' : activeCategory;
            }
        }

        function renderDynamicPricePresets() {
            const row = document.getElementById('pricePresetsRow');
            if (!row) return;
            const tc = getTC();
            if (!tc || tc <= 1) return;
            const roundClean = (val) => {
                const step = val >= 10000 ? 1000 : 500;
                return Math.max(step, Math.round(val / step) * step);
            };
            const t1 = roundClean(15 * tc);
            const t2 = roundClean(40 * tc);
            const t3 = roundClean(80 * tc);
            const fmt = (n) => 'Bs. ' + Number(n).toLocaleString('es-VE', { maximumFractionDigits: 0 });
            row.innerHTML = `
                <button type="button" class="price-preset-btn active" data-min="" data-max="">Todos</button>
                <button type="button" class="price-preset-btn" data-min="0" data-max="${t1}">Hasta ${fmt(t1)}</button>
                <button type="button" class="price-preset-btn" data-min="${t1}" data-max="${t2}">${fmt(t1)} - ${fmt(t2)}</button>
                <button type="button" class="price-preset-btn" data-min="${t2}" data-max="${t3}">${fmt(t2)} - ${fmt(t3)}</button>
                <button type="button" class="price-preset-btn" data-min="${t3}" data-max="">+${fmt(t3)}</button>
            `;
        }

        function resetAllFilters() {
            filterStock = 'IN_STOCK'; // Por defecto siempre ocultar agotados
            filterPriceMin = null;
            filterPriceMax = null;
            filterSort = 'DEFAULT';

            const minIn = document.getElementById('priceMinInput');
            const maxIn = document.getElementById('priceMaxInput');
            if (minIn) minIn.value = '';
            if (maxIn) maxIn.value = '';

            document.querySelectorAll('.price-preset-btn').forEach(btn => {
                if (!btn.getAttribute('data-min') && !btn.getAttribute('data-max')) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });

            updateFilterUI();
            renderProducts();
        }

        // Renderizado de Productos
        function renderProducts(reset = true) {
            checkCarouselVisibility();
            if (reset) {
                // Preparar términos de búsqueda limpios
                let searchTerms = [];
                if (searchQuery.trim() !== '') {
                    const normalizedQuery = normalizeText(searchQuery);
                    searchTerms = normalizedQuery.split(/\s+/)
                                                 .filter(w => w.length > 0 && !STOPWORDS.has(w))
                                                 .map(stemWord);
                }

                // Filtrar productos aplicando categoría, vehículo, disponibilidad, precio y búsqueda
                const allFiltered = productsData.filter(product => {
                    // Filtro por categoría
                    const matchesCategory = activeCategory === 'ALL' || product.category === activeCategory;
                    
                    // Filtro por vehículo
                    const matchesVehicle = matchesVehicleFilter(product, activeVehicle);

                    // Filtro por disponibilidad / stock
                    let matchesStock = true;
                    const isCombo = isPromoKitOrCombo(product);
                    if (filterStock === 'IN_STOCK') {
                        matchesStock = isCombo || (!product.is_out_of_stock && (Number(product.total_stock) > 0));
                    } else if (filterStock === 'OUT_OF_STOCK') {
                        matchesStock = !isCombo && (product.is_out_of_stock || (Number(product.total_stock) <= 0));
                    }

                    // Filtro por rango de precio (Bs.)
                    let matchesPrice = true;
                    const priceBs = getProductMinPriceBs(product);
                    if (filterPriceMin !== null && filterPriceMin > 0) {
                        matchesPrice = matchesPrice && (priceBs >= filterPriceMin);
                    }
                    if (filterPriceMax !== null && filterPriceMax > 0) {
                        matchesPrice = matchesPrice && (priceBs > 0 && priceBs <= filterPriceMax);
                    }

                    if (!matchesCategory || !matchesVehicle || !matchesStock || !matchesPrice) {
                        return false;
                    }

                    if (searchTerms.length > 0) {
                        const tokens = getProductTokens(product);
                        let score = 0;
                        searchTerms.forEach(term => {
                            if (tokens.some(t => t.includes(term))) {
                                score++;
                            }
                        });
                        product._searchScore = score;
                        return score > 0;
                    } else {
                        product._searchScore = 0;
                        return true;
                    }
                });

                // Dividir en Coincidencia Total vs Coincidencia Parcial
                if (searchTerms.length > 0) {
                    const exactMatches = allFiltered.filter(p => p._searchScore === searchTerms.length);
                    const partialMatches = allFiltered.filter(p => p._searchScore < searchTerms.length);
                    
                    // Ordenar parciales por relevancia
                    partialMatches.sort((a, b) => b._searchScore - a._searchScore);
                    
                    currentFilteredProducts = [...exactMatches, ...partialMatches];
                    window._hasExactMatches = exactMatches.length > 0;
                    window._hasSearchTerms = true;
                    window._searchTermsLength = searchTerms.length;
                } else {
                    currentFilteredProducts = allFiltered;
                    window._hasExactMatches = false;
                    window._hasSearchTerms = false;
                    window._searchTermsLength = 0;
                }

                // Criterio de Ordenación si no es DEFAULT
                if (filterSort === 'PRICE_ASC') {
                    currentFilteredProducts.sort((a, b) => {
                        const pa = (a.is_out_of_stock || Number(a.total_stock) <= 0) ? Infinity : (getProductMinPriceBs(a) || Infinity);
                        const pb = (b.is_out_of_stock || Number(b.total_stock) <= 0) ? Infinity : (getProductMinPriceBs(b) || Infinity);
                        return pa - pb;
                    });
                } else if (filterSort === 'PRICE_DESC') {
                    currentFilteredProducts.sort((a, b) => {
                        const pa = (a.is_out_of_stock || Number(a.total_stock) <= 0) ? -1 : (getProductMinPriceBs(a) || 0);
                        const pb = (b.is_out_of_stock || Number(b.total_stock) <= 0) ? -1 : (getProductMinPriceBs(b) || 0);
                        return pb - pa;
                    });
                } else if (filterSort === 'STOCK_DESC') {
                    currentFilteredProducts.sort((a, b) => {
                        const sa = Number(a.total_stock) || 0;
                        const sb = Number(b.total_stock) || 0;
                        return sb - sa;
                    });
                }

                // Actualizar barra de estado y contadores de filtros
                updateFilterUI();

                // Si no hay productos, mostrar estado vacío con salida a WhatsApp
                if (currentFilteredProducts.length === 0) {
                    productsGrid.style.display = 'none';
                    emptyState.style.display = 'flex';
                    const q = (searchQuery || '').trim();
                    const emptyTitle = document.getElementById('emptyStateTitle');
                    const emptyDesc = document.getElementById('emptyStateDesc');
                    const emptyWaBtn = document.getElementById('emptyStateWaBtn');
                    const emptyWaLabel = document.getElementById('emptyStateWaLabel');
                    const emptyOutBtn = document.getElementById('emptyStateIncludeOutBtn');
                    if (emptyTitle) {
                        emptyTitle.innerText = q ? `No encontramos "${q}" en pantalla` : 'No hay repuestos con esos filtros';
                    }
                    if (emptyDesc) {
                        emptyDesc.innerText = 'Muchas piezas tienen nombres técnicos distintos o acaban de llegar al almacén. Pregúntanos directo por WhatsApp.';
                    }
                    if (emptyWaBtn) {
                        const vTxt = activeVehicle && activeVehicle !== 'ALL' ? ` para ${activeVehicle}` : '';
                        const waText = q
                            ? `¡Hola TODO PARTES HORIZONTE! Busqué "${q}"${vTxt} en su catálogo web y no me apareció. ¿Lo tienen disponible o algún equivalente?`
                            : `¡Hola TODO PARTES HORIZONTE! Necesito ayuda buscando un repuesto${vTxt} en su catálogo web.`;
                        emptyWaBtn.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waText)}`;
                    }
                    if (emptyWaLabel) {
                        emptyWaLabel.innerText = q ? `Preguntar por "${q}" en WhatsApp` : 'Consultar repuesto por WhatsApp';
                    }
                    if (emptyOutBtn) {
                        emptyOutBtn.style.display = (filterStock === 'IN_STOCK') ? 'inline-flex' : 'none';
                    }
                    return;
                }

                productsGrid.style.display = 'grid';
                emptyState.style.display = 'none';
                productsGrid.innerHTML = '';
                currentProductIndex = 0;

                // Desconectar observer previo si existe
                if (productObserver) {
                    productObserver.disconnect();
                }
            }

            // Obtener el siguiente lote de productos
            const nextBatch = currentFilteredProducts.slice(currentProductIndex, currentProductIndex + productsPerPage);
            if (nextBatch.length === 0) return;

            // Generar HTML de las tarjetas
            let gridHtml = '';
            nextBatch.forEach((product, index) => {
                // Insertar divisor si pasamos a coincidencia parcial
                if (window._hasSearchTerms && product._searchScore < (window._searchTermsLength || 0)) {
                    const hasSeparator = document.getElementById('searchSeparator') || gridHtml.includes('id="searchSeparator"');
                    if (!hasSeparator) {
                        if (window._hasExactMatches) {
                            gridHtml += `
                                <div id="searchSeparator" class="search-separator" style="grid-column: 1 / -1; margin: 24px 0 12px 0; font-size: 16px; font-weight: 700; color: var(--text-secondary); border-top: 1px solid var(--border-color); padding-top: 16px; text-transform: uppercase; letter-spacing: 0.5px;">Artículos que podrían interesarte</div>
                            `;
                        } else {
                            gridHtml += `
                                <div id="searchSeparator" class="search-separator" style="grid-column: 1 / -1; margin: 12px 0 20px 0; font-size: 15px; font-weight: 500; color: var(--text-secondary); background: rgba(255, 106, 0, 0.04); border: 1px dashed rgba(255, 106, 0, 0.25); padding: 12px 16px; border-radius: 8px; text-align: center;">No encontramos coincidencias exactas, pero estos artículos podrían interesarte:</div>
                            `;
                        }
                    }
                }

                let isLcp = reset && index < 4;
                let imgPriority = isLcp ? 'fetchpriority="high" loading="eager" decoding="async"' : 'loading="lazy" decoding="async"';
                
                const priceInfo = getProductPriceInfo(product);

                // Prefila el mensaje de consulta de WhatsApp
                const cardUrl = `${window.location.origin}${window.location.pathname}?producto=${product.slug || product.id}`;
                const cardWaLabel = priceInfo.isPromoCombo
                    ? 'Armar'
                    : (priceInfo.isAgotado || !priceInfo.priceText ? 'Consultar' : 'Pedir');
                let waMsgText = '';
                if (priceInfo.isPromoCombo) {
                    waMsgText = `¡Hola! Me interesa armar el combo de: *${product.description}* (Categoría: *${product.category}*).\n¿Qué marcas y repuestos tienen disponibles para este kit?\nEnlace: ${cardUrl}`;
                } else if (priceInfo.isAgotado) {
                    waMsgText = `¡Hola! Me interesa consultar por el repuesto: *${product.description}* (Categoría: *${product.category}*).\nVeo que figura agotado, ¿tienen fecha estimada de llegada o algún equivalente?\nEnlace: ${cardUrl}`;
                } else if (priceInfo.priceText) {
                    waMsgText = `¡Hola! Quiero pedir el repuesto: *${product.description}* (Categoría: *${product.category}*).\nPrecio: ${priceInfo.priceText}\n¿Me confirman disponibilidad?\nEnlace: ${cardUrl}`;
                } else {
                    waMsgText = `¡Hola! Estoy interesado en el repuesto: *${product.description}* (Categoría: *${product.category}*).\n¿Tienen disponibilidad y precio?\nEnlace: ${cardUrl}`;
                }
                const waMsg = encodeURIComponent(waMsgText);
                const whatsappLink = `https://wa.me/${WHATSAPP_NUMBER}?text=${waMsg}`;

                let priceRowHtml = '';
                if (priceInfo.isPromoCombo) {
                    priceRowHtml = `<div class="card-price-row"><span class="badge-combo-armable">Combo Armable</span></div>`;
                } else if (priceInfo.isAgotado) {
                    priceRowHtml = `<div class="card-price-row"><span class="badge-agotado">Agotado</span></div>`;
                } else if (priceInfo.priceText) {
                    priceRowHtml = `<div class="card-price-row"><span class="card-price-val">${priceInfo.priceText}</span></div>`;
                }

                const photoBadgeHtml = priceInfo.isPromoCombo
                    ? `<span class="photo-badge-combo">Combo Armable</span>`
                    : (priceInfo.isAgotado ? `<span class="photo-badge-agotado">Agotado</span>` : '');

                gridHtml += `
                    <div class="product-card" id="card-${product.id}">
                        <div class="card-img-wrapper" onclick="openLightbox('${product.id}')" role="button" tabindex="0" aria-label="Ver detalles del repuesto">
                            <span class="category-badge"><span>${product.category}</span></span>
                            ${photoBadgeHtml}
                            <img src="${product.image_path}" alt="${product.description}" class="product-img img-lazy" ${imgPriority} width="280" height="350" onload="this.classList.add('img-loaded')" onerror="if(!this.dataset.retried){this.dataset.retried='1';this.src=this.src.split('?')[0]+'?v='+Date.now();}">
                        </div>
                        <div class="card-content">
                            <div class="product-desc" title="${product.description}">${product.description}</div>
                            ${product.oem ? `<div class="product-oem" style="font-family: monospace; font-size: 11px; color: var(--text-secondary); background: rgba(255, 106, 0, 0.05); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(255, 106, 0, 0.15); align-self: flex-start; margin-top: -4px;">OEM: ${product.oem.split('/')[0].trim()}</div>` : ''}
                            ${priceRowHtml}
                            <div class="card-actions">
                                <a href="${whatsappLink}" target="_blank" rel="noopener noreferrer" class="card-btn" id="btn-wa-${product.id}" aria-label="${cardWaLabel} repuesto por WhatsApp">
                                    <svg aria-hidden="true" viewBox="0 0 24 24">
                                        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
                                    </svg>
                                    <span>${cardWaLabel}</span>
                                </a>
                                <button class="card-btn-add" id="btn-add-${product.id}" onclick="event.stopPropagation(); addToCart('${product.id}')" aria-label="Agregar a tu lista de pedido">
                                    <svg aria-hidden="true" viewBox="0 0 24 24">
                                        <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                                    </svg>
                                    <span>Lista</span>
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            });
            
            productsGrid.insertAdjacentHTML('beforeend', gridHtml);
            currentProductIndex += nextBatch.length;

            // Configurar el IntersectionObserver para cargar más si aún hay productos
            if (currentProductIndex < currentFilteredProducts.length) {
                const lastCard = productsGrid.lastElementChild;
                
                productObserver = new IntersectionObserver((entries) => {
                    if (entries[0].isIntersecting) {
                        productObserver.unobserve(lastCard);
                        renderProducts(false); // Cargar siguiente página
                    }
                }, {
                    rootMargin: '200px' // Cargar 200px antes de llegar al final
                });
                
                productObserver.observe(lastCard);
            }
        }
// Apertura del Lightbox Modal
        window.openLightbox = function(productId) {
            window.currentProductId = productId;
            openLightboxDirect(productId);
            syncStateToURL(true);
        };

        // Cierre del Lightbox Modal (mediante historial o directo)
        function closeLightbox() {
            const urlParams = new URLSearchParams(window.location.search);
            if (hasNavigatedWithinApp && urlParams.has('producto')) {
                history.back();
            } else {
                closeLightboxDirect();
                syncStateToURL(false);
                parseURLState();
            }
        }

        // Cierre directo del DOM del Lightbox
        function closeLightboxDirect() {
            lightbox.classList.remove('active');
            document.body.style.overflow = ''; // Restaurar scroll
            window.currentProductId = null;

            // Restaurar título y metadatos SEO por defecto
            if (window.originalTitle) {
                document.title = window.originalTitle;
            }
            const descMeta = document.querySelector('meta[name="description"]');
            if (descMeta && window.originalDesc) {
                descMeta.setAttribute('content', window.originalDesc);
            }

            setTimeout(() => {
                if (!lightbox.classList.contains('active')) {
                    lightboxImg.src = '';
                }
            }, 300);
        }

        // Alternar entre vista de fotos y vista de carpetas
        function switchView(view) {
            activeView = view;
            
            if (activeView === 'PHOTOS') {
                if (btnViewPhotos) btnViewPhotos.classList.add('active');
                if (btnViewFolders) btnViewFolders.classList.remove('active');
                
                categoriesScrollContainer.style.display = (searchQuery && searchQuery.trim() !== '') ? 'none' : 'block';
                productsGrid.style.display = 'grid';
                foldersGrid.style.display = 'none';
                
                renderProducts();
            } else {
                if (btnViewPhotos) btnViewPhotos.classList.remove('active');
                if (btnViewFolders) btnViewFolders.classList.add('active');
                
                categoriesScrollContainer.style.display = 'none';
                productsGrid.style.display = 'none';
                foldersGrid.style.display = 'grid';
                
                // Ocultar botón de volver al estar en el menú principal de carpetas
                document.getElementById('navBackContainer').style.display = 'none';
                
                renderFolders();
            }
            window.scrollTo({ top: 0, behavior: 'instant' });
        }

        // Renderizado de Carpetas (Categorías como tarjetas visuales)
        function renderFolders() {
            checkCarouselVisibility();
            // Filtrar productos por vehículo, stock y buscador
            const vehicleFiltered = productsData.filter(product => {
                const matchesVehicle = matchesVehicleFilter(product, activeVehicle);
                
                let matchesStock = true;
                const isCombo = isPromoKitOrCombo(product);
                if (filterStock === 'IN_STOCK') {
                    matchesStock = isCombo || (!product.is_out_of_stock && (Number(product.total_stock) > 0));
                } else if (filterStock === 'OUT_OF_STOCK') {
                    matchesStock = !isCombo && (product.is_out_of_stock || (Number(product.total_stock) <= 0));
                }

                let matchesSearch = true;
                if (searchQuery.trim() !== '') {
                    const normalizedQuery = normalizeText(searchQuery);
                    const terms = normalizedQuery.split(/\s+/).filter(t => t.length > 0);
                    matchesSearch = terms.every(term => {
                        const inDesc = normalizeText(product.description).includes(term);
                        const inCat = normalizeText(product.category).includes(term);
                        const inOem = normalizeText(product.oem).includes(term);
                        const inKeywords = (product.keywords || []).some(k => normalizeText(k).includes(term));
                        return inDesc || inCat || inOem || inKeywords;
                    });
                }
                return matchesVehicle && matchesStock && matchesSearch;
            });

            const counts = {};
            vehicleFiltered.forEach(p => {
                counts[p.category] = (counts[p.category] || 0) + 1;
            });

            const categories = Object.keys(counts).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));

            if (categories.length === 0) {
                foldersGrid.style.display = 'none';
                emptyState.style.display = 'flex';
                return;
            }

            foldersGrid.style.display = 'grid';
            emptyState.style.display = 'none';

            let foldersHtml = '';
            categories.forEach((cat, index) => {
                const count = counts[cat];
                const countText = count === 1 ? '1 repuesto' : `${count} repuestos`;
                const folderId = `folder-${cat.replace(/\s+/g, '-')}`;
                // Variar sutilmente el angulo del degradado por tarjeta
                const gradAngle = 120 + (index % 5) * 15;

                foldersHtml += `
                    <div class="category-card" onclick="selectFolderCategory('${cat.replace(/'/g, "\\'")}')" id="${folderId}" role="button" tabindex="0">
                        <div class="category-card-bg-layer">
                            <svg style="position: absolute; right: -20px; bottom: -20px; width: 140px; height: 140px; color: rgba(255, 106, 0, 0.03); pointer-events: none;" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
                                <circle cx="12" cy="12" r="4"></circle>
                                <path d="M12 2v2M12 20v2M4 12H2M22 12h-2M19.07 4.93l-1.41 1.41M6.34 17.66l-1.41 1.41M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41"></path>
                                <circle cx="12" cy="12" r="7" stroke-dasharray="2 2"></circle>
                            </svg>
                        </div>
                        <svg class="category-card-icon" aria-hidden="true" viewBox="0 0 24 24">
                            <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
                        </svg>
                        <div class="category-card-count-badge">${count}</div>
                        <div class="category-card-content">
                            <div class="category-card-name">${cat}</div>
                            <div class="category-card-subtitle">${countText}</div>
                        </div>
                    </div>
                `;
            });

            foldersGrid.innerHTML = foldersHtml;

            // Ajustar tamaño de fuente dinámicamente
            requestAnimationFrame(() => { resizeFolderCardNames(); });
        }

        // Función reutilizable para ajustar tipografía dinámica de carpetas
        function resizeFolderCardNames() {
            // Deshabilitado para mantener tipografía uniforme y legible en todo el catálogo (controlado por CSS)
        }

        // Selección de carpeta desde la vista de carpetas
        window.selectFolderCategory = function(category) {
            activeCategory = category;
            activeView = 'PHOTOS';
            syncStateToURL(true);
            parseURLState();
            window.scrollTo({ top: 0, behavior: 'instant' });
            
            // Increment feedback interaction
            incrementInteractionCount();
        };

        // Retorno al menú de carpetas (con soporte de navegación)
        window.goBackToFolders = function() {
            const urlParams = new URLSearchParams(window.location.search);
            if (hasNavigatedWithinApp && (urlParams.has('categoria') || urlParams.has('buscar') || urlParams.has('producto'))) {
                history.back();
            } else {
                activeCategory = 'ALL';
                activeView = 'FOLDERS';
                searchQuery = '';
                if (searchInput) searchInput.value = '';
                syncStateToURL(false);
                parseURLState();
                window.scrollTo({ top: 0, behavior: 'instant' });
            }
        };

        function goBackToFoldersDirect() {
            activeCategory = 'ALL';
            searchQuery = '';
            searchInput.value = '';
            
            activeView = 'FOLDERS';
            categoriesScrollContainer.style.display = 'none';
            productsGrid.style.display = 'none';
            foldersGrid.style.display = 'grid';
            
            document.getElementById('navBackContainer').style.display = 'none';
            renderFolders();
        }

        // Manejador del botón físico de atrás en el teléfono (popstate)
        window.addEventListener('popstate', (event) => {
            parseURLState();
        });

        // Renderizar enlaces de contacto y redes en cabecera (Opción A)
        function renderSocialLinks(data) {
            const container = document.getElementById('socialLinksHeader');
            if (!container) return;
            
            let html = `
                <a href="/informacion" class="contact-link home-btn" title="Conoce más sobre nosotros" aria-label="Sobre nosotros" onclick="trackEvent('clic_ver_informacion', { origen: 'catalogo_header' })">
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>
                    <span>Nosotros</span>
                </a>
            `;
            
            // Decodificar enlaces y número antes de renderizar
            const whatsappNum = deobfuscate(data.whatsapp_number);
            const instagramUrl = deobfuscate(data.instagram_url);
            const facebookUrl = deobfuscate(data.facebook_url);
            const mapsUrl = deobfuscate(data.maps_url);
            const reviewsUrl = deobfuscate(data.reviews_url);
            
            // WhatsApp
            if (whatsappNum) {
                const generalMsg = encodeURIComponent(`¡Hola! Vengo desde el catálogo online y me gustaría hacer una consulta.`);
                html += `
                    <a href="https://wa.me/${whatsappNum}?text=${generalMsg}" target="_blank" rel="noopener noreferrer" class="contact-link whatsapp" title="Escribir por WhatsApp" aria-label="Escribir por WhatsApp" onclick="trackEvent('contacto_whatsapp', { origen: 'catalogo_header' })">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>
                        <span>WhatsApp</span>
                    </a>
                `;
            }
            
            // Instagram
            if (instagramUrl) {
                html += `
                    <a href="${instagramUrl}" target="_blank" rel="noopener noreferrer" class="contact-link instagram" title="Instagram" aria-label="Instagram" onclick="trackEvent('clic_redes_sociales', { red_social: 'instagram', origen: 'catalogo_header' })">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.051.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>
                        <span>Instagram</span>
                    </a>
                `;
            }
            
            // Facebook
            if (facebookUrl) {
                html += `
                    <a href="${facebookUrl}" target="_blank" rel="noopener noreferrer" class="contact-link facebook" title="Facebook" aria-label="Facebook" onclick="trackEvent('clic_redes_sociales', { red_social: 'facebook', origen: 'catalogo_header' })">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>
                        <span>Facebook</span>
                    </a>
                `;
            }
            
            // Google Maps
            if (mapsUrl) {
                html += `
                    <a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" class="contact-link google-maps" title="Ubicación en Google Maps" aria-label="Ubicación en Google Maps" onclick="trackEvent('clic_ver_mapa', { origen: 'catalogo_header' })">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 0C7.802 0 4.4 3.402 4.4 7.602C4.4 13.01 12 24 12 24S19.6 13.01 19.6 7.602C19.6 3.402 16.198 0 12 0ZM12 10.4C10.454 10.4 9.2 9.146 9.2 7.6C9.2 6.054 10.454 4.8 12 4.8C13.546 4.8 14.8 6.054 14.8 7.6C14.8 9.146 13.546 10.4 12 10.4Z"/></svg>
                        <span>Ubicación</span>
                    </a>
                `;
            }
            
            // Google Reviews
            if (reviewsUrl) {
                html += `
                    <a href="${reviewsUrl}" target="_blank" rel="noopener noreferrer" class="contact-link google-reviews" title="Opiniones en Google" aria-label="Opiniones en Google" onclick="trackEvent('clic_ver_resenas', { origen: 'catalogo_header' })">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
                        <span>Opiniones</span>
                    </a>
                `;
            }
            
            container.innerHTML = html;
        }

        // Registro de Eventos
        function setupEventListeners() {
            // Interceptar click en el logo para navegación fluida SPA
            const logoLink = document.getElementById('logoBrandLink');
            if (logoLink) {
                logoLink.addEventListener('click', (e) => {
                    const isHomepage = window.location.pathname.endsWith('index.html') || 
                                       window.location.pathname.endsWith('/') || 
                                       !window.location.pathname.includes('.html');
                    if (isHomepage) {
                        e.preventDefault();
                        activeCategory = 'ALL';
                        activeView = 'PHOTOS';
                        searchQuery = '';
                        if (searchInput) searchInput.value = '';
                        syncStateToURL(false);
                        parseURLState();
                        window.scrollTo({ top: 0, behavior: 'instant' });
                    }
                });
            }

            // Evento Buscador (Búsqueda en tiempo real deduplicada + reporte de 0 resultados)
            let searchDebounceTimer = null;
            let lastTrackedSearch = '';

            function trackSearchOnce(rawTerm, origen) {
                const clean = String(rawTerm || '').trim();
                const normKey = normalizeText(clean);
                if (clean.length < 2 || normKey === lastTrackedSearch) return;
                lastTrackedSearch = normKey;
                const count = Array.isArray(currentFilteredProducts) ? currentFilteredProducts.length : null;
                trackEvent('buscar_producto', {
                    search_term: clean,
                    origen: origen,
                    results_count: count
                });
                incrementInteractionCount();
            }

            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && e.target.value.trim().length >= 2) {
                    clearTimeout(searchDebounceTimer);
                    if (searchQuery !== e.target.value) {
                        searchQuery = e.target.value;
                        renderProducts();
                    }
                    trackSearchOnce(e.target.value, 'catalogo_search_enter');
                }
            });

            const btnClearSearch = document.getElementById('btnClearSearch');
            if (btnClearSearch) {
                btnClearSearch.addEventListener('click', () => {
                    clearTimeout(searchDebounceTimer);
                    lastTrackedSearch = '';
                    searchInput.value = '';
                    searchQuery = '';
                    btnClearSearch.style.display = 'none';
                    activeCategory = 'ALL';
                    activeView = 'PHOTOS';
                    syncStateToURL(false);
                    parseURLState();
                    searchInput.focus();
                });
            }

            searchInput.addEventListener('input', (e) => {
                const oldQuery = searchQuery;
                searchQuery = e.target.value;
                if (btnClearSearch) {
                    btnClearSearch.style.display = searchQuery.trim() ? 'flex' : 'none';
                }

                clearTimeout(searchDebounceTimer);
                if (searchQuery.trim() !== '') {
                    const wasFolders = activeView === 'FOLDERS';
                    activeCategory = 'ALL';
                    activeView = 'PHOTOS';
                    
                    syncStateToURL(false);
                    
                    document.getElementById('navBackContainer').style.display = 'flex';
                    document.getElementById('currentViewTitle').innerText = `Buscando: "${searchQuery}"`;
                    
                    categoriesScrollContainer.style.display = 'none';
                    productsGrid.style.display = 'grid';
                    foldersGrid.style.display = 'none';
                    
                    renderProducts();

                    if (searchQuery.trim().length >= 2) {
                        const pendingTerm = searchQuery.trim();
                        searchDebounceTimer = setTimeout(() => {
                            trackSearchOnce(pendingTerm, 'catalogo_search');
                        }, 700);
                    }
                    
                    if (wasFolders || oldQuery.trim() === '') {
                        window.scrollTo({ top: 0, behavior: 'instant' });
                    }
                } else {
                    lastTrackedSearch = '';
                    // Volver a la vista por defecto (fotos) al borrar
                    activeCategory = 'ALL';
                    activeView = 'PHOTOS';
                    syncStateToURL(false);
                    parseURLState();
                    window.scrollTo({ top: 0, behavior: 'instant' });
                }
            });

            // Cambiar de vista (Fotos / Carpetas)
            if (btnViewPhotos) {
                btnViewPhotos.addEventListener('click', () => {
                    activeView = 'PHOTOS';
                    syncStateToURL(true);
                    parseURLState();
                });
            }
            if (btnViewFolders) {
                btnViewFolders.addEventListener('click', () => {
                    activeView = 'FOLDERS';
                    activeCategory = 'ALL';
                    syncStateToURL(true);
                    parseURLState();
                });
            }

            // Control de Filtros (Botón, Panel y Barra Rápida)
            const btnToggleFilters = document.getElementById('btnToggleFilters');
            if (btnToggleFilters) {
                btnToggleFilters.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleFiltersPanel();
                });
            }

            const btnCloseFiltersPanel = document.getElementById('btnCloseFiltersPanel');
            if (btnCloseFiltersPanel) {
                btnCloseFiltersPanel.addEventListener('click', () => {
                    toggleFiltersPanel(false);
                });
            }

            const btnApplyAndClose = document.getElementById('btnApplyAndClose');
            if (btnApplyAndClose) {
                btnApplyAndClose.addEventListener('click', () => {
                    toggleFiltersPanel(false);
                    activateProductFilterMode();
                    renderProducts();
                });
            }

            // Quick chip: Solo disponibles (ocultar agotados)
            const quickInStockBtn = document.getElementById('quickFilterInStock');
            if (quickInStockBtn) {
                quickInStockBtn.addEventListener('click', () => {
                    filterStock = (filterStock === 'IN_STOCK') ? 'ALL' : 'IN_STOCK';
                    trackEvent('filtrar_stock', {
                        filtro: filterStock,
                        origen: 'quick_chip'
                    });
                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            }

            // Select de ordenación rápida
            const sortSelect = document.getElementById('sortSelect');
            if (sortSelect) {
                sortSelect.addEventListener('change', (e) => {
                    filterSort = e.target.value;
                    trackEvent('ordenar_catalogo', {
                        criterio: filterSort,
                        origen: 'sort_select'
                    });
                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            }

            // Radios de disponibilidad en el panel
            document.querySelectorAll('input[name="filterStockRadio"]').forEach(radio => {
                radio.addEventListener('change', (e) => {
                    filterStock = e.target.value;
                    trackEvent('filtrar_stock', {
                        filtro: filterStock,
                        origen: 'panel_radio'
                    });
                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            });

            // Radios de ordenación en el panel
            document.querySelectorAll('input[name="filterSortRadio"]').forEach(radio => {
                radio.addEventListener('change', (e) => {
                    filterSort = e.target.value;
                    trackEvent('ordenar_catalogo', {
                        criterio: filterSort,
                        origen: 'panel_radio'
                    });
                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            });

            // Presets de precios rápidos en el panel (delegación para presets dinámicos)
            const pricePresetsRow = document.getElementById('pricePresetsRow');
            if (pricePresetsRow) {
                pricePresetsRow.addEventListener('click', (e) => {
                    const btn = e.target.closest('.price-preset-btn');
                    if (!btn) return;
                    pricePresetsRow.querySelectorAll('.price-preset-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');

                    const minVal = btn.getAttribute('data-min');
                    const maxVal = btn.getAttribute('data-max');

                    filterPriceMin = minVal ? parseFloat(minVal) : null;
                    filterPriceMax = maxVal ? parseFloat(maxVal) : null;

                    const minIn = document.getElementById('priceMinInput');
                    const maxIn = document.getElementById('priceMaxInput');
                    if (minIn) minIn.value = minVal || '';
                    if (maxIn) maxIn.value = maxVal || '';

                    trackEvent('filtrar_precio_preset', {
                        min: filterPriceMin,
                        max: filterPriceMax,
                        origen: 'price_presets'
                    });

                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            }

            const emptyIncludeOutBtn = document.getElementById('emptyStateIncludeOutBtn');
            if (emptyIncludeOutBtn) {
                emptyIncludeOutBtn.addEventListener('click', () => {
                    filterStock = 'ALL';
                    updateFilterUI();
                    renderCategories();
                    renderProducts();
                });
            }
            const emptyResetBtn = document.getElementById('emptyStateResetBtn');
            if (emptyResetBtn) {
                emptyResetBtn.addEventListener('click', () => {
                    searchQuery = '';
                    if (searchInput) searchInput.value = '';
                    if (btnClearSearch) btnClearSearch.style.display = 'none';
                    activeCategory = 'ALL';
                    resetAllFilters();
                    renderCategories();
                    syncStateToURL(false);
                    parseURLState();
                });
            }
            const emptyWaBtn = document.getElementById('emptyStateWaBtn');
            if (emptyWaBtn) {
                emptyWaBtn.addEventListener('click', () => {
                    trackEvent('contacto_whatsapp', {
                        origen: 'empty_state',
                        termino_busqueda: searchQuery || ''
                    });
                });
            }

            // Botón aplicar rango de precio manual
            const btnApplyPrice = document.getElementById('btnApplyPriceRange');
            if (btnApplyPrice) {
                btnApplyPrice.addEventListener('click', () => {
                    const minIn = document.getElementById('priceMinInput');
                    const maxIn = document.getElementById('priceMaxInput');
                    const minVal = minIn && minIn.value !== '' ? parseFloat(minIn.value) : null;
                    const maxVal = maxIn && maxIn.value !== '' ? parseFloat(maxIn.value) : null;

                    filterPriceMin = (minVal !== null && !isNaN(minVal) && minVal >= 0) ? minVal : null;
                    filterPriceMax = (maxVal !== null && !isNaN(maxVal) && maxVal >= 0) ? maxVal : null;

                    document.querySelectorAll('.price-preset-btn').forEach(b => b.classList.remove('active'));

                    trackEvent('filtrar_precio_manual', {
                        min: filterPriceMin,
                        max: filterPriceMax,
                        origen: 'price_manual_inputs'
                    });

                    activateProductFilterMode();
                    updateFilterUI();
                    renderProducts();
                });
            }

            // Botones de limpiar filtros
            const btnClearAll = document.getElementById('btnClearAllFilters');
            if (btnClearAll) {
                btnClearAll.addEventListener('click', () => {
                    resetAllFilters();
                });
            }

            const btnResetFilters = document.getElementById('btnResetFilters');
            if (btnResetFilters) {
                btnResetFilters.addEventListener('click', () => {
                    resetAllFilters();
                });
            }

            // Cerrar Lightbox con botón
            lightboxClose.addEventListener('click', closeLightbox);

            // Cerrar Lightbox al hacer clic fuera del contenido
            lightbox.addEventListener('click', (e) => {
                if (e.target === lightbox) {
                    closeLightbox();
                }
            });

            // Cerrar con tecla Escape
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && lightbox.classList.contains('active')) {
                    closeLightbox();
                }
            });

            // Colapso dinámico de cabecera con histéresis:
            // De bajada: colapsa rápidamente (> 25px) para dar prioridad a los productos.
            // De subida: solo se expande al llegar al tope absoluto (altura máxima, scrollY <= 5px).
            const headerEl = document.querySelector('header');
            const wrapperEl = document.querySelector('.header-wrapper');
            const collapseThreshold = 25;
            const expandThreshold = 5;
            let isScrollTicking = false;

            function handleHeaderScroll() {
                if (!headerEl) return;
                const scrollY = window.scrollY || window.pageYOffset || 0;
                
                if (!headerEl.classList.contains('collapsed')) {
                    if (scrollY > collapseThreshold) {
                        headerEl.classList.add('collapsed');
                        if (wrapperEl) wrapperEl.classList.add('collapsed');
                    }
                } else {
                    if (scrollY <= expandThreshold) {
                        headerEl.classList.remove('collapsed');
                        if (wrapperEl) wrapperEl.classList.remove('collapsed');
                    }
                }
            }

            window.addEventListener('scroll', () => {
                if (!isScrollTicking) {
                    window.requestAnimationFrame(() => {
                        handleHeaderScroll();
                        isScrollTicking = false;
                    });
                    isScrollTicking = true;
                }
            }, { passive: true });

            // Inicializar estado al cargar
            setTimeout(handleHeaderScroll, 50);

            let lastWidth = window.innerWidth;
            window.addEventListener('resize', () => {
                if (window.innerWidth !== lastWidth) {
                    lastWidth = window.innerWidth;
                    handleHeaderScroll();
                    resizeFolderCardNames();
                }
            });

            // Eventos de control del Carrito y comportamiento dinámico del FAB
            const fabWhatsappBtn = document.getElementById('fabWhatsapp');
            if (fabWhatsappBtn) {
                fabWhatsappBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    toggleCart();
                });
                
                // Comportamiento dinámico de píldora auto-expandible
                fabWhatsappBtn.classList.add('expanded');
                setTimeout(() => {
                    fabWhatsappBtn.classList.remove('expanded');
                }, 3500);

                if (window.matchMedia('(hover: hover)').matches) {
                    fabWhatsappBtn.addEventListener('mouseenter', () => {
                        fabWhatsappBtn.classList.add('expanded');
                    });
                    fabWhatsappBtn.addEventListener('mouseleave', () => {
                        fabWhatsappBtn.classList.remove('expanded');
                    });
                }
            }

            const cartCloseBtn = document.getElementById('cartCloseBtn');
            if (cartCloseBtn) {
                cartCloseBtn.addEventListener('click', () => {
                    toggleCart(false);
                });
            }

            const cartOverlay = document.getElementById('cartOverlay');
            if (cartOverlay) {
                cartOverlay.addEventListener('click', () => {
                    toggleCart(false);
                });
            }

            const cartDeliveryMount = document.getElementById('cartDeliveryMount');
            if (cartDeliveryMount && window.TPHDelivery) {
                window.TPHDelivery.mount('cart', cartDeliveryMount, {
                    basePath: './',
                    onChange: () => renderCart()
                });
            }

            const cartSubmitBtn = document.getElementById('cartSubmitBtn');
            if (cartSubmitBtn) {
                cartSubmitBtn.addEventListener('click', () => {
                    sendCartToWhatsApp();
                });
            }

            // Rastreo de click en botones de consultar directos (Catálogo)
            document.addEventListener('click', (e) => {
                const cardBtn = e.target.closest('.card-btn');
                if (cardBtn && cardBtn.id && cardBtn.id.startsWith('btn-wa-')) {
                    const productId = cardBtn.id.replace('btn-wa-', '');
                    const product = productsData.find(p => p.id === productId);
                    if (product) {
                        trackEvent('consultar_producto_whatsapp', {
                            item_name: product.description,
                            item_id: product.id,
                            categoria: product.category,
                            origen: 'tarjeta_grid'
                        });
                        incrementInteractionCount();
                    }
                }
                
                // Track category clicks for feedback
                if (e.target.closest('.category-item')) {
                    incrementInteractionCount();
                }
            });
        }

        document.addEventListener('DOMContentLoaded', () => {
            initFeedbackModal();
        });

        /* ========================================================
           LÓGICA DEL MODAL FLOTANTE DE FEEDBACK Y REDES SOCIALES
           ======================================================== */
        const FEEDBACK_INTERACTIONS_KEY = "feedback_interaction_count";
        const FEEDBACK_SHOWN_KEY = "feedback_modal_shown";
        const INTERACTIONS_THRESHOLD = 3; // Trigger after 3 interactions

        function incrementInteractionCount() {
            // No interrumpir la sesión de compra durante la búsqueda activa.
            let count = parseInt(sessionStorage.getItem(FEEDBACK_INTERACTIONS_KEY) || "0", 10);
            count++;
            sessionStorage.setItem(FEEDBACK_INTERACTIONS_KEY, count.toString());
        }

        function initFeedbackModal() {
            if (sessionStorage.getItem(FEEDBACK_SHOWN_KEY) === "true") return;
            const overlay = document.getElementById('feedbackModalOverlay');
            if (overlay) {
                overlay.style.display = 'none';
                overlay.classList.remove('active');
            }
        }

        function showFeedbackModal() {
            const overlay = document.getElementById('feedbackModalOverlay');
            const content = document.getElementById('feedbackModalContent');
            const card = document.getElementById('feedbackModalCard');
            if (!overlay || !content || !card) return;

            if (typeof PRODUCTS_DATA === 'undefined') return;
            
            const whatsappNum = deobfuscate(PRODUCTS_DATA.whatsapp_number);
            const instagramUrl = deobfuscate(PRODUCTS_DATA.instagram_url);
            const facebookUrl = deobfuscate(PRODUCTS_DATA.facebook_url);
            const reviewsUrl = deobfuscate(PRODUCTS_DATA.reviews_url);

            const variants = [];

            if (instagramUrl) {
                variants.push({
                    type: 'instagram',
                    title: '¡Síguenos en Instagram!',
                    text: 'Conoce nuestras novedades, fotos reales de repuestos Isuzu y tips de mantenimiento directamente en tu feed.',
                    buttonText: 'Seguir en Instagram',
                    url: instagramUrl,
                    icon: `<svg viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.051.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>`
                });
            }

            if (facebookUrl) {
                variants.push({
                    type: 'facebook',
                    title: '¡Únete a nuestra comunidad!',
                    text: 'Visítanos en Facebook para estar al tanto de ofertas especiales, consultas directas y novedades de nuestro inventario.',
                    buttonText: 'Visitar en Facebook',
                    url: facebookUrl,
                    icon: `<svg viewBox="0 0 24 24"><path d="M14 22V13h3l.5-4H14V7c0-1 .3-1.5 1.5-1.5h2V2c-.6 0-1.8-.1-3.2-.1C11.5 1.9 9 3.7 9 7.2V9H6v4h3v9h5z"/></svg>`
                });
            }

            if (whatsappNum) {
                const whatsappChatUrl = `https://wa.me/${whatsappNum}?text=${encodeURIComponent("Hola, me gustaría recibir asesoría técnica y cotizaciones rápidas sobre repuestos Isuzu.")}`;
                variants.push({
                    type: 'whatsapp',
                    title: '¿Necesitas asesoría técnica?',
                    text: 'Conversa directamente con nuestros especialistas en repuestos Isuzu y cotiza en segundos vía chat.',
                    buttonText: 'Chatear por WhatsApp',
                    url: whatsappChatUrl,
                    icon: `<svg viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.455 5.703 1.456h.004c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg>`
                });
            }

            if (reviewsUrl) {
                variants.push({
                    type: 'google',
                    title: '¡Tu opinión nos importa mucho!',
                    text: '¿Te ha sido de utilidad este catálogo online? Déjanos una reseña corta en Google para seguir mejorando el servicio.',
                    buttonText: 'Dejar Opinión en Google',
                    url: reviewsUrl,
                    icon: `<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>`
                });
            }

            if (variants.length === 0) return;

            const randomIndex = Math.floor(Math.random() * variants.length);
            const selected = variants[randomIndex];

            card.className = "feedback-modal-card";
            card.classList.add(`modal-variant-${selected.type}`);

            let modalHTML = '';

            if (selected.type === 'google') {
                modalHTML = `
                    <div class="feedback-modal-header">
                        <div class="feedback-modal-icon-container">
                            ${selected.icon}
                        </div>
                        <h3 class="feedback-modal-title">${selected.title}</h3>
                    </div>
                    <div class="feedback-modal-body">
                        <div id="feedbackRatingSection">
                            <p class="feedback-modal-text">${selected.text}</p>
                            <div class="feedback-stars-container" id="feedbackStarsContainer">
                                <span class="feedback-star" data-rating="1">&#9733;</span>
                                <span class="feedback-star" data-rating="2">&#9733;</span>
                                <span class="feedback-star" data-rating="3">&#9733;</span>
                                <span class="feedback-star" data-rating="4">&#9733;</span>
                                <span class="feedback-star" data-rating="5">&#9733;</span>
                            </div>
                            <div class="feedback-modal-actions">
                                <a href="${selected.url}" id="googleFeedbackBtn" target="_blank" rel="noopener noreferrer" class="feedback-btn-primary" onclick="handleFeedbackSubmit(true)">
                                    ${selected.buttonText}
                                </a>
                                <button class="feedback-btn-secondary" onclick="closeFeedbackModal()">Quizás más tarde</button>
                            </div>
                        </div>
                        <div class="feedback-success-state" id="feedbackSuccessState">
                            <div class="feedback-success-checkmark">&#10004;</div>
                            <h4 class="feedback-modal-title" style="color: #25d366; font-size: 18px;">¡Muchas gracias!</h4>
                            <p class="feedback-modal-text" style="margin-bottom: 0; font-size: 14px;">Tu valoración nos ayuda a seguir creciendo y ofreciéndote el mejor servicio.</p>
                        </div>
                    </div>
                `;
            } else {
                modalHTML = `
                    <div class="feedback-modal-header">
                        <div class="feedback-modal-icon-container">
                            ${selected.icon}
                        </div>
                        <h3 class="feedback-modal-title">${selected.title}</h3>
                    </div>
                    <div class="feedback-modal-body">
                        <p class="feedback-modal-text">${selected.text}</p>
                        <div class="feedback-modal-actions">
                            <a href="${selected.url}" target="_blank" rel="noopener noreferrer" class="feedback-btn-primary" onclick="handleFeedbackSubmit(false, '${selected.type}')">
                                ${selected.buttonText}
                            </a>
                            <button class="feedback-btn-secondary" onclick="closeFeedbackModal()">Quizás más tarde</button>
                        </div>
                    </div>
                `;
            }

            content.innerHTML = modalHTML;

            overlay.style.display = 'flex';
            overlay.offsetHeight;
            overlay.classList.add('active');

            trackEvent('ver_modal_feedback', { tipo_modal: selected.type });

            if (selected.type === 'google') {
                setupGoogleStars(selected.url);
            }
        }

        function setupGoogleStars(reviewsUrl) {
            const starsContainer = document.getElementById('feedbackStarsContainer');
            if (!starsContainer) return;

            const stars = starsContainer.querySelectorAll('.feedback-star');

            stars.forEach(star => {
                star.addEventListener('mouseover', () => {
                    const rating = parseInt(star.getAttribute('data-rating'), 10);
                    highlightStars(stars, rating);
                });

                star.addEventListener('mouseout', () => {
                    highlightStars(stars, 0);
                });

                star.addEventListener('click', () => {
                    const rating = parseInt(star.getAttribute('data-rating'), 10);
                    
                    if (rating >= 4) {
                        trackEvent('valoracion_estrellas_alta', { estrellas: rating });
                        window.open(reviewsUrl, '_blank', 'noopener,noreferrer');
                        showFeedbackSuccessState();
                    } else {
                        trackEvent('valoracion_estrellas_baja', { estrellas: rating });
                        showFeedbackSuccessState();
                    }
                });
            });
        }

        function highlightStars(stars, rating) {
            stars.forEach(star => {
                const starRating = parseInt(star.getAttribute('data-rating'), 10);
                if (starRating <= rating) {
                    star.classList.add('hovered');
                } else {
                    star.classList.remove('hovered');
                }
            });
        }

        function showFeedbackSuccessState() {
            const ratingSection = document.getElementById('feedbackRatingSection');
            const successSection = document.getElementById('feedbackSuccessState');
            if (ratingSection && successSection) {
                ratingSection.style.display = 'none';
                successSection.style.display = 'flex';
                sessionStorage.setItem(FEEDBACK_SHOWN_KEY, "true");
                setTimeout(closeFeedbackModal, 3000);
            }
        }

        window.handleFeedbackSubmit = function(isGoogle, type = '') {
            sessionStorage.setItem(FEEDBACK_SHOWN_KEY, "true");
            if (isGoogle) {
                trackEvent('conversion_feedback_google', { accion: 'clic_dejar_opinion' });
            } else {
                trackEvent(`conversion_feedback_${type}`, { accion: 'clic_enlace_social' });
            }
            setTimeout(closeFeedbackModal, 500);
        };

        window.closeFeedbackModal = function() {
            const overlay = document.getElementById('feedbackModalOverlay');
            if (!overlay) return;

            overlay.classList.remove('active');
            setTimeout(() => {
                overlay.style.display = 'none';
                sessionStorage.setItem(FEEDBACK_SHOWN_KEY, "true");
            }, 400);
        };

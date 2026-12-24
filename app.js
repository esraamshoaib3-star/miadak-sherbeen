    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // شاشة التحميل تتشال أول ما التطبيق يخلص يجهّز (وفي حالة أي خطأ تتشال برضه)
    function hideBootSplash() {
      const el = document.getElementById('bootSplash');
      if (!el || el.classList.contains('is-gone')) return;
      el.classList.add('is-gone');
      setTimeout(() => { if (el.parentNode) el.remove(); }, 320);
    }
    setTimeout(hideBootSplash, 8000);
    window.addEventListener('error', hideBootSplash);

    (async function boot() {
    const cfg = window.APP_CONFIG || {};
    const CONFIGURED = Boolean(
      cfg.SUPABASE_URL &&
      cfg.SUPABASE_ANON_KEY &&
      !cfg.SUPABASE_URL.includes('YOUR_PROJECT_ID') &&
      !cfg.SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_ANON_KEY')
    );

    // supabase-js بيتحمّل من الملف المحلي بس لو config.js فيه قيم حقيقية،
    // وبعد ما الصفحة ترسم — عمره ما يعطّل أول رسمة
    let supabaseLib = null;
    if (CONFIGURED) {
      supabaseLib = await new Promise((resolve) => {
        const tag = document.createElement('script');
        tag.src = './supabase.min.js';
        tag.async = true;
        tag.onload = () => resolve(window.supabase || null);
        tag.onerror = () => resolve(null);
        document.head.appendChild(tag);
      });
    }

    const IS_LIVE = Boolean(CONFIGURED && supabaseLib);
    const sb = IS_LIVE ? supabaseLib.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

    const DEMO_STORAGE_KEY = 'miadak_sherbeen_live_demo_v1';

    function getUpcomingDays() {
      const labels = ['اليوم', 'بكرة', 'بعد بكرة'];
      const fmt = new Intl.DateTimeFormat('ar-EG', { weekday: 'short', day: 'numeric', month: 'short' });
      return labels.map((label, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i);
        return { key: d.toISOString().slice(0, 10), label, sub: fmt.format(d) };
      });
    }
    const UPCOMING_DAYS = getUpcomingDays();
    const TODAY_KEY = UPCOMING_DAYS[0].key;

    const DEMO_BUSINESSES = [
      {
        id: 'demo-1', name: 'عيادة النور للأسنان (تجريبي)', category: 'medical', category_label: 'عيادة طبية',
        area: 'شارع البحر، شربين', tagline: 'كشف وتبييض وحشو تجميلي بدون انتظار', rating: 4.9,
        phone: '201000000001', hours: '02:00 م - 10:00 م',
        slots: ['02:00 م', '03:00 م', '04:00 م', '05:00 م', '06:00 م', '07:00 م', '08:00 م'],
        blocked_today: ['06:00 م'],
        services: [{ id: 's1', name: 'كشف أسنان', price: 200, duration: '25 د' }, { id: 's2', name: 'تنظيف جير', price: 450, duration: '40 د' }]
      },
      {
        id: 'demo-2', name: 'صالون إيليت للحلاقة (تجريبي)', category: 'salon', category_label: 'حلاقة وتجميل',
        area: 'شارع الجمهورية، شربين', tagline: 'قص شعر حديث وتهذيب ذقن بالتزام كامل بالوقت', rating: 4.8,
        phone: '201000000002', hours: '12:00 م - 11:00 م',
        slots: ['12:00 م', '02:00 م', '04:00 م', '06:00 م', '08:00 م', '09:30 م'],
        blocked_today: [],
        services: [{ id: 's3', name: 'قص شعر', price: 100, duration: '30 د' }, { id: 's4', name: 'شعر + ذقن', price: 160, duration: '45 د' }]
      }
    ];

    let businesses = [];
    let ownerBookings = [];
    let demoBookings = [];
    let currentUser = null;
    let authMode = 'login';
    let activeTab = 'explore';
    let selectedCategory = 'all';
    let searchQuery = '';
    let ownerSelectedBiz = 'all';
    let ownerStatusFilter = 'all';

    let modalBizId = null;
    let modalServiceId = null;
    let modalDateKey = UPCOMING_DAYS[0].key;
    let modalSlot = null;
    let modalBookedSlots = [];

    function loadDemo() {
      try {
        const raw = localStorage.getItem(DEMO_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.businesses)) businesses = parsed.businesses;
          if (Array.isArray(parsed.demoBookings)) demoBookings = parsed.demoBookings;
          return;
        }
      } catch (e) {}
      businesses = DEMO_BUSINESSES.slice();
      demoBookings = [];
    }

    function saveDemo() {
      try {
        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ businesses, demoBookings }));
      } catch (e) {}
    }

    function showToast(msg) {
      const t = document.getElementById('toast');
      t.textContent = msg;
      t.classList.remove('hidden');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(() => t.classList.add('hidden'), 2800);
    }

    // الأيقونات بقت SVG جوه الصفحة نفسها، فمفيش حاجة تتعمل هنا
    function safeIcons() {}

    function statusMeta(status) {
      if (status === 'confirmed') return { label: 'مؤكد', cls: 'bg-teal-50 text-teal-800 border-teal-200' };
      if (status === 'completed') return { label: 'مكتمل', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
      if (status === 'cancelled') return { label: 'ملغي', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
      return { label: 'قيد الانتظار', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    }

    function buildWhatsappUrl(phone, text) {
      const digits = String(phone || '').replace(/\D/g, '');
      const normalized = digits.startsWith('20') ? digits : (digits.startsWith('0') ? '2' + digits : '20' + digits);
      return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
    }

    function renderBanner() {
      const el = document.getElementById('statusBanner');
      if (IS_LIVE) {
        el.className = 'mb-4 rounded-xl bg-teal-50 border border-teal-200/80 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-teal-900';
        el.innerHTML = `<svg class="w-4 h-4 text-teal-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-wifi"/></svg><p>متصل بقاعدة البيانات الحقيقية (<strong>Supabase</strong>) — كل الحجوزات متزامنة مباشرة بين الموبايلات.</p>`;
      } else {
        el.className = 'mb-4 rounded-xl bg-amber-50 border border-amber-200/80 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900';
        el.innerHTML = `<svg class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-info"/></svg><p>التطبيق يعمل حالياً في <strong>وضع العرض التجريبي</strong>. لتشغيله حقيقياً، ضع رابط ومفتاح <strong>Supabase</strong> في ملف <code>config.js</code> (انظر <code>README_AR.md</code>).</p>`;
      }
      safeIcons();
    }

    async function fetchBusinesses() {
      if (!IS_LIVE) return;
      const { data, error } = await sb.from('businesses').select('*').order('created_at', { ascending: false });
      if (error) { showToast('تعذر تحميل المشاريع'); return; }
      businesses = data || [];
    }

    async function fetchOwnerBookings() {
      if (!IS_LIVE) { ownerBookings = demoBookings.slice(); return; }
      if (!currentUser) { ownerBookings = []; return; }
      const { data, error } = await sb.from('bookings').select('*').order('created_at', { ascending: false });
      if (error) { showToast('تعذر تحميل الحجوزات'); return; }
      ownerBookings = data || [];
    }

    async function fetchBookedSlotsForModal(bizId, dateKey) {
      if (!IS_LIVE) {
        return demoBookings
          .filter(b => b.business_id === bizId && b.date_key === dateKey && b.status !== 'cancelled')
          .map(b => b.slot);
      }
      const { data, error } = await sb.rpc('get_booked_slots', { p_business_id: bizId, p_date_key: dateKey });
      if (error || !data) return [];
      return data.map(r => r.slot);
    }

    function setTab(tab) {
      activeTab = tab;
      document.querySelectorAll('.tab-btn').forEach(btn => {
        const active = btn.dataset.tab === tab;
        btn.className = `tab-btn py-2 px-2 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition ${active ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`;
      });
      document.getElementById('view-explore').classList.toggle('hidden', tab !== 'explore');
      document.getElementById('view-lookup').classList.toggle('hidden', tab !== 'lookup');
      document.getElementById('view-owner').classList.toggle('hidden', tab !== 'owner');
      renderAll();
    }

    function renderExplore() {
      document.querySelectorAll('.cat-btn').forEach(btn => {
        const active = btn.dataset.cat === selectedCategory;
        btn.className = `cat-btn shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold border transition flex items-center gap-1.5 ${active ? 'bg-teal-700 text-white border-teal-700 shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:border-teal-300'}`;
      });

      const q = searchQuery.trim().toLowerCase();
      const filtered = businesses.filter(biz => {
        const catOk = selectedCategory === 'all' || biz.category === selectedCategory;
        const svcs = Array.isArray(biz.services) ? biz.services : [];
        const hay = `${biz.name} ${biz.area} ${biz.tagline} ${biz.category_label} ${svcs.map(s => s.name).join(' ')}`.toLowerCase();
        return catOk && (!q || hay.includes(q));
      });

      document.getElementById('resultsCount').textContent = `(${filtered.length})`;
      const grid = document.getElementById('businessGrid');
      if (!filtered.length) {
        grid.innerHTML = `<div class="col-span-full bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm font-bold text-slate-600">لا توجد مشاريع مضافة حالياً مطابقة للبحث</div>`;
        return;
      }

      grid.innerHTML = filtered.map(biz => {
        const svcs = Array.isArray(biz.services) && biz.services.length ? biz.services : [{ name: 'حجز موعد', price: 100 }];
        const minPrice = Math.min(...svcs.map(s => Number(s.price) || 0));
        const iconName = biz.category === 'medical' ? 'stethoscope' : (biz.category === 'salon' ? 'scissors' : 'briefcase');
        const accentCls = biz.category === 'medical' ? 'bg-sky-50 text-sky-700' : (biz.category === 'salon' ? 'bg-amber-50 text-amber-700' : 'bg-teal-50 text-teal-700');
        return `
          <article class="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm hover:shadow-md hover:border-teal-200 transition flex flex-col justify-between gap-3">
            <div class="space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-start gap-3 min-w-0">
                  <div class="w-11 h-11 rounded-xl ${accentCls} flex items-center justify-center shrink-0">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-${iconName}"/></svg>
                  </div>
                  <div class="min-w-0">
                    <span class="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 mb-1">${biz.category_label}</span>
                    <h3 class="text-sm font-extrabold text-slate-900 leading-snug">${biz.name}</h3>
                    <p class="text-xs text-slate-500 flex items-center gap-1 mt-0.5"><svg class="w-3 h-3 text-teal-600 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-map-pin"/></svg> ${biz.area}</p>
                  </div>
                </div>
                <div class="shrink-0 flex items-center gap-1 bg-amber-50 text-amber-800 px-2 py-1 rounded-lg text-xs font-extrabold">
                  <svg class="w-3 h-3 fill-amber-500 text-amber-500" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-star"/></svg> ${biz.rating || 5.0}
                </div>
              </div>
              <p class="text-xs text-slate-600 leading-relaxed">${biz.tagline || ''}</p>
              <div class="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span class="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-700 border border-slate-200/70">يبدأ من ${minPrice} ج</span>
              </div>
            </div>
            <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <span class="text-[11px] text-slate-500 flex items-center gap-1"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-clock"/></svg> ${biz.hours}</span>
              <button type="button" data-book-id="${biz.id}" class="open-book-btn px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold transition shadow-sm">احجز الآن</button>
            </div>
          </article>
        `;
      }).join('');
      safeIcons();
    }

    async function renderOwner() {
      const authCard = document.getElementById('ownerAuthCard');
      const workspace = document.getElementById('ownerWorkspace');
      const signOutBtn = document.getElementById('signOutBtn');

      if (IS_LIVE && !currentUser) {
        authCard.classList.remove('hidden');
        workspace.classList.add('hidden');
        safeIcons();
        return;
      }

      authCard.classList.add('hidden');
      workspace.classList.remove('hidden');
      signOutBtn.classList.toggle('hidden', !IS_LIVE);

      await fetchOwnerBookings();
      const myBiz = IS_LIVE ? businesses.filter(b => b.owner_id === currentUser.id) : businesses;
      const sel = document.getElementById('ownerBusinessSelect');
      sel.innerHTML = `<option value="all">كل مشاريعي (${myBiz.length})</option>` +
        myBiz.map(b => `<option value="${b.id}">${b.name}</option>`).join('');
      if (!myBiz.some(b => b.id === ownerSelectedBiz)) ownerSelectedBiz = 'all';
      sel.value = ownerSelectedBiz;

      const myIds = new Set(myBiz.map(b => b.id));
      const scoped = ownerBookings.filter(b =>
        myIds.has(b.business_id) && (ownerSelectedBiz === 'all' || b.business_id === ownerSelectedBiz)
      );

      document.getElementById('kpiTotal').textContent = String(scoped.length);
      document.getElementById('kpiPending').textContent = String(scoped.filter(b => b.status === 'pending').length);
      document.getElementById('kpiConfirmed').textContent = String(scoped.filter(b => b.status === 'confirmed' || b.status === 'completed').length);
      const rev = scoped.filter(b => b.status !== 'cancelled').reduce((s, b) => s + Number(b.price || 0), 0);
      document.getElementById('kpiRevenue').innerHTML = `${rev} <span class="text-xs font-bold text-slate-500">ج</span>`;

      const slotPanel = document.getElementById('slotControlPanel');
      if (ownerSelectedBiz === 'all') {
        slotPanel.classList.add('hidden');
      } else {
        const biz = myBiz.find(b => b.id === ownerSelectedBiz);
        slotPanel.classList.remove('hidden');
        const blocked = biz.blocked_today || [];
        document.getElementById('ownerSlotsGrid').innerHTML = (biz.slots || []).map(s => {
          const isBooked = scoped.some(b => b.business_id === biz.id && b.date_key === TODAY_KEY && b.slot === s && b.status !== 'cancelled');
          if (isBooked) return `<span class="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200">${s} (محجوز)</span>`;
          const isBlocked = blocked.includes(s);
          return `<button type="button" data-toggle-slot="${s}" class="toggle-slot-btn px-3 py-1.5 rounded-xl text-xs font-bold border transition ${isBlocked ? 'bg-rose-50 text-rose-700 border-rose-200 line-through' : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-teal-400'}">${s} ${isBlocked ? '(مغلق)' : '(متاح)'}</button>`;
        }).join('');
      }

      document.querySelectorAll('.status-filter-btn').forEach(btn => {
        const active = btn.dataset.statusFilter === ownerStatusFilter;
        btn.className = `status-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${active ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;
      });

      const visible = scoped.filter(b => ownerStatusFilter === 'all' || b.status === ownerStatusFilter);
      const listEl = document.getElementById('ownerBookingsList');
      if (!visible.length) {
        listEl.innerHTML = `<div class="p-8 text-center text-xs font-bold text-slate-500">لا توجد حجوزات مطابقة حالياً</div>`;
        return;
      }

      listEl.innerHTML = visible.map(b => {
        const biz = businesses.find(x => x.id === b.business_id);
        const st = statusMeta(b.status);
        const waReply = `أهلاً أ/ ${b.customer_name}، بخصوص حجزك رقم ${b.booking_code} في ${biz ? biz.name : ''} يوم ${b.date_label} الساعة ${b.slot}.`;
        return `
          <div class="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-extrabold text-slate-900">${b.customer_name}</span>
                <span class="text-[11px] text-slate-500 font-semibold">${b.customer_phone}</span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${st.cls}">${st.label}</span>
              </div>
              <p class="text-xs text-slate-600"><strong>${biz ? biz.name : ''}</strong> • ${b.service_name} (${b.price} ج)</p>
              <p class="text-[11px] text-slate-500">${b.booking_code} • ${b.date_label} الساعة ${b.slot}${b.note ? ` • ${b.note}` : ''}</p>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              ${b.status === 'pending' ? `<button type="button" data-action="confirmed" data-bid="${b.id}" class="owner-action-btn px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-bold">تأكيد</button>` : ''}
              ${b.status === 'confirmed' ? `<button type="button" data-action="completed" data-bid="${b.id}" class="owner-action-btn px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold">إتمام</button>` : ''}
              ${b.status !== 'cancelled' && b.status !== 'completed' ? `<button type="button" data-action="cancelled" data-bid="${b.id}" class="owner-action-btn px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold">إلغاء</button>` : ''}
              <a href="${buildWhatsappUrl(b.customer_phone, waReply)}" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold flex items-center gap-1"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#i-message-circle"/></svg> واتساب</a>
            </div>
          </div>
        `;
      }).join('');
      safeIcons();
    }

    function renderAll() {
      if (activeTab === 'explore') renderExplore();
      if (activeTab === 'owner') renderOwner();
    }

    async function openBookingModal(bizId) {
      const biz = businesses.find(b => b.id === bizId);
      if (!biz) return;
      modalBizId = biz.id;
      const svcs = Array.isArray(biz.services) ? biz.services : [];
      modalServiceId = svcs[0] ? svcs[0].id : 'default';
      modalDateKey = UPCOMING_DAYS[0].key;
      modalSlot = null;
      modalBookedSlots = await fetchBookedSlotsForModal(biz.id, modalDateKey);

      document.getElementById('modalBizName').textContent = biz.name;
      document.getElementById('modalBizMeta').textContent = `${biz.category_label} • ${biz.area}`;
      document.getElementById('bookingForm').classList.remove('hidden');
      document.getElementById('bookingSuccessView').classList.add('hidden');
      document.getElementById('bookingFormError').classList.add('hidden');
      document.getElementById('custNote').value = '';
      renderBookingModalSelections();
      document.getElementById('bookingModal').classList.remove('hidden');
      safeIcons();
    }

    function renderBookingModalSelections() {
      const biz = businesses.find(b => b.id === modalBizId);
      if (!biz) return;
      const svcs = Array.isArray(biz.services) ? biz.services : [];
      document.getElementById('modalServicesList').innerHTML = svcs.map(s => `
        <button type="button" data-service-id="${s.id}" class="pick-service-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-right transition ${s.id === modalServiceId ? 'bg-teal-50 border-teal-600 text-teal-900' : 'bg-white border-slate-200'}">
          <div><p class="text-xs font-extrabold">${s.name}</p><p class="text-[11px] text-slate-500">المدة: ${s.duration || '30 د'}</p></div>
          <span class="text-xs font-extrabold text-teal-700">${s.price} ج</span>
        </button>
      `).join('');

      document.getElementById('modalDaysList').innerHTML = UPCOMING_DAYS.map(d => `
        <button type="button" data-day-key="${d.key}" class="pick-day-btn p-2 rounded-xl border text-center transition ${d.key === modalDateKey ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-slate-700 border-slate-200'}">
          <p class="text-xs font-extrabold">${d.label}</p><p class="text-[10px] ${d.key === modalDateKey ? 'text-teal-100' : 'text-slate-500'}">${d.sub}</p>
        </button>
      `).join('');

      document.getElementById('modalSlotsList').innerHTML = (biz.slots || []).map(s => {
        const disabled = modalBookedSlots.includes(s) || (modalDateKey === TODAY_KEY && (biz.blocked_today || []).includes(s));
        const active = modalSlot === s && !disabled;
        return `<button type="button" data-slot="${s}" ${disabled ? 'disabled' : ''} class="pick-slot-btn py-2 px-2 rounded-xl border text-[11px] font-bold transition ${disabled ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed line-through' : active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-slate-800 border-slate-200 hover:border-teal-400'}">${s}</button>`;
      }).join('');
    }

    // Event bindings
    document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
    document.getElementById('searchInput').addEventListener('input', e => { searchQuery = e.target.value; renderExplore(); });
    document.querySelectorAll('.cat-btn').forEach(btn => btn.addEventListener('click', () => { selectedCategory = btn.dataset.cat; renderExplore(); }));
    document.getElementById('refreshExploreBtn').addEventListener('click', async () => { await fetchBusinesses(); renderExplore(); showToast('تم تحديث القائمة'); });
    document.getElementById('businessGrid').addEventListener('click', e => {
      const btn = e.target.closest('.open-book-btn');
      if (btn) openBookingModal(btn.dataset.bookId);
    });

    document.getElementById('closeBookingModal').addEventListener('click', () => document.getElementById('bookingModal').classList.add('hidden'));
    document.getElementById('doneBookingBtn').addEventListener('click', () => { document.getElementById('bookingModal').classList.add('hidden'); setTab('lookup'); });
    document.getElementById('modalServicesList').addEventListener('click', e => {
      const b = e.target.closest('.pick-service-btn');
      if (b) { modalServiceId = b.dataset.serviceId; renderBookingModalSelections(); }
    });
    document.getElementById('modalDaysList').addEventListener('click', async e => {
      const b = e.target.closest('.pick-day-btn');
      if (!b) return;
      modalDateKey = b.dataset.dayKey;
      modalSlot = null;
      modalBookedSlots = await fetchBookedSlotsForModal(modalBizId, modalDateKey);
      renderBookingModalSelections();
    });
    document.getElementById('modalSlotsList').addEventListener('click', e => {
      const b = e.target.closest('.pick-slot-btn');
      if (b && !b.disabled) { modalSlot = b.dataset.slot; renderBookingModalSelections(); }
    });

    document.getElementById('bookingForm').addEventListener('submit', async e => {
      e.preventDefault();
      const errBox = document.getElementById('bookingFormError');
      if (!modalSlot) { errBox.textContent = 'من فضلك اختار وقت متاح.'; errBox.classList.remove('hidden'); return; }
      errBox.classList.add('hidden');

      const biz = businesses.find(b => b.id === modalBizId);
      const svc = (biz.services || []).find(s => s.id === modalServiceId) || { name: 'حجز', price: 100 };
      const day = UPCOMING_DAYS.find(d => d.key === modalDateKey);
      const payload = {
        booking_code: 'SHB-' + Math.floor(1100 + Math.random() * 8800),
        business_id: biz.id,
        service_name: svc.name,
        price: Number(svc.price) || 0,
        date_key: day.key,
        date_label: day.label,
        slot: modalSlot,
        customer_name: document.getElementById('custName').value.trim(),
        customer_phone: document.getElementById('custPhone').value.trim(),
        note: document.getElementById('custNote').value.trim(),
        status: 'pending'
      };

      if (IS_LIVE) {
        const { error } = await sb.from('bookings').insert(payload);
        if (error) {
          errBox.textContent = 'عذراً، هذا الموعد تم حجزه للتو أو حدث خطأ. جرّب وقت آخر.';
          errBox.classList.remove('hidden');
          modalBookedSlots = await fetchBookedSlotsForModal(biz.id, day.key);
          renderBookingModalSelections();
          return;
        }
      } else {
        demoBookings.unshift({ ...payload, id: 'db-' + Date.now() });
        saveDemo();
      }

      document.getElementById('bookingSummaryBox').innerHTML = `
        <div class="flex justify-between"><span class="text-slate-500">رقم الحجز:</span><strong class="text-teal-800">${payload.booking_code}</strong></div>
        <div class="flex justify-between"><span class="text-slate-500">المكان:</span><strong>${biz.name}</strong></div>
        <div class="flex justify-between"><span class="text-slate-500">الخدمة:</span><strong>${payload.service_name} (${payload.price} ج)</strong></div>
        <div class="flex justify-between"><span class="text-slate-500">الموعد:</span><strong>${payload.date_label} — ${payload.slot}</strong></div>
      `;
      const waMsg = `مرحباً، حجز جديد رقم ${payload.booking_code} في ${biz.name}\nالخدمة: ${payload.service_name}\nالموعد: ${payload.date_label} الساعة ${payload.slot}\nالاسم: ${payload.customer_name}\nالموبايل: ${payload.customer_phone}`;
      document.getElementById('successWhatsappBtn').href = buildWhatsappUrl(biz.phone, waMsg);
      document.getElementById('bookingForm').classList.add('hidden');
      document.getElementById('bookingSuccessView').classList.remove('hidden');
      showToast(`تم تسجيل حجزك رقم ${payload.booking_code}`);
      safeIcons();
    });

    // Lookup booking
    document.getElementById('lookupForm').addEventListener('submit', async e => {
      e.preventDefault();
      const code = document.getElementById('lookupCode').value.trim();
      const phone = document.getElementById('lookupPhone').value.trim();
      const resEl = document.getElementById('lookupResult');
      let found = null;

      if (IS_LIVE) {
        const { data } = await sb.rpc('lookup_booking', { p_code: code, p_phone: phone });
        if (data && data.length) found = data[0];
      } else {
        const digits = phone.replace(/\D/g, '');
        const b = demoBookings.find(x => x.booking_code.toUpperCase() === code.toUpperCase() && x.customer_phone.replace(/\D/g, '') === digits);
        if (b) {
          const biz = businesses.find(z => z.id === b.business_id);
          found = { ...b, business_name: biz ? biz.name : '', business_phone: biz ? biz.phone : '' };
        }
      }

      if (!found) {
        resEl.innerHTML = `<div class="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs font-bold text-slate-600">لم يتم العثور على حجز مطابق. تأكد من رقم الحجز ورقم الموبايل.</div>`;
        return;
      }

      const st = statusMeta(found.status);
      const canCancel = found.status === 'pending' || found.status === 'confirmed';
      resEl.innerHTML = `
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="flex items-center gap-2"><span class="text-xs font-extrabold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md">${found.booking_code}</span><span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${st.cls}">${st.label}</span></div>
            <h4 class="text-sm font-extrabold text-slate-900">${found.business_name}</h4>
            <p class="text-xs text-slate-600">${found.service_name} (${found.price} ج) • ${found.date_label} — ${found.slot}</p>
          </div>
          <div class="flex items-center gap-2">
            ${canCancel ? `<button type="button" id="cancelLookupBtn" class="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold">إلغاء الحجز</button>` : ''}
            <a href="${buildWhatsappUrl(found.business_phone, `أستفسر عن حجزي رقم ${found.booking_code}`)}" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">واتساب</a>
          </div>
        </div>
      `;

      const cancelBtn = document.getElementById('cancelLookupBtn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', async () => {
          if (IS_LIVE) {
            await sb.rpc('cancel_customer_booking', { p_code: code, p_phone: phone });
          } else {
            const target = demoBookings.find(x => x.booking_code.toUpperCase() === code.toUpperCase());
            if (target) target.status = 'cancelled';
            saveDemo();
          }
          showToast('تم إلغاء الحجز');
          document.getElementById('lookupForm').dispatchEvent(new Event('submit'));
        });
      }
    });

    // Auth bindings
    document.getElementById('authModeLogin').addEventListener('click', () => {
      authMode = 'login';
      document.getElementById('authModeLogin').className = 'py-1.5 rounded-lg bg-white text-teal-800 shadow-sm';
      document.getElementById('authModeSignup').className = 'py-1.5 rounded-lg text-slate-600';
      document.getElementById('authSubmitBtn').textContent = 'دخول';
    });
    document.getElementById('authModeSignup').addEventListener('click', () => {
      authMode = 'signup';
      document.getElementById('authModeSignup').className = 'py-1.5 rounded-lg bg-white text-teal-800 shadow-sm';
      document.getElementById('authModeLogin').className = 'py-1.5 rounded-lg text-slate-600';
      document.getElementById('authSubmitBtn').textContent = 'إنشاء حساب جديد';
    });
    document.getElementById('authForm').addEventListener('submit', async e => {
      e.preventDefault();
      if (!IS_LIVE) return;
      const errBox = document.getElementById('authError');
      errBox.classList.add('hidden');
      const email = document.getElementById('authEmail').value.trim();
      const password = document.getElementById('authPassword').value;
      const res = authMode === 'login'
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password });
      if (res.error) { errBox.textContent = res.error.message; errBox.classList.remove('hidden'); return; }
      currentUser = res.data.user;
      await fetchBusinesses();
      showToast(authMode === 'login' ? 'تم تسجيل الدخول' : 'تم إنشاء الحساب بنجاح');
      renderOwner();
    });
    document.getElementById('signOutBtn').addEventListener('click', async () => {
      if (IS_LIVE) await sb.auth.signOut();
      currentUser = null;
      showToast('تم تسجيل الخروج');
      renderOwner();
    });

    // Owner bindings
    document.getElementById('ownerBusinessSelect').addEventListener('change', e => { ownerSelectedBiz = e.target.value; renderOwner(); });
    document.querySelectorAll('.status-filter-btn').forEach(btn => btn.addEventListener('click', () => { ownerStatusFilter = btn.dataset.statusFilter; renderOwner(); }));

    document.getElementById('ownerSlotsGrid').addEventListener('click', async e => {
      const btn = e.target.closest('.toggle-slot-btn');
      if (!btn || ownerSelectedBiz === 'all') return;
      const biz = businesses.find(b => b.id === ownerSelectedBiz);
      if (!biz) return;
      const slot = btn.dataset.toggleSlot;
      const current = Array.isArray(biz.blocked_today) ? biz.blocked_today.slice() : [];
      const next = current.includes(slot) ? current.filter(s => s !== slot) : [...current, slot];
      biz.blocked_today = next;
      if (IS_LIVE) await sb.from('businesses').update({ blocked_today: next }).eq('id', biz.id);
      else saveDemo();
      showToast(next.includes(slot) ? `تم إغلاق موعد ${slot}` : `تم فتح موعد ${slot}`);
      renderOwner();
    });

    document.getElementById('ownerBookingsList').addEventListener('click', async e => {
      const btn = e.target.closest('.owner-action-btn');
      if (!btn) return;
      const bid = btn.dataset.bid;
      const action = btn.dataset.action;
      if (IS_LIVE) {
        await sb.from('bookings').update({ status: action }).eq('id', bid);
      } else {
        const b = demoBookings.find(x => x.id === bid);
        if (b) b.status = action;
        saveDemo();
      }
      showToast('تم تحديث حالة الحجز');
      renderOwner();
    });

    // Add business
    document.getElementById('openAddBizBtn').addEventListener('click', () => document.getElementById('addBizModal').classList.remove('hidden'));
    document.getElementById('closeAddBizModal').addEventListener('click', () => document.getElementById('addBizModal').classList.add('hidden'));
    document.getElementById('addBizForm').addEventListener('submit', async e => {
      e.preventDefault();
      const cat = document.getElementById('newBizCat').value;
      const map = { medical: 'عيادة طبية', salon: 'حلاقة وتجميل', other: 'خدمة محلية' };
      const payload = {
        name: document.getElementById('newBizName').value.trim(),
        category: cat,
        category_label: map[cat] || 'خدمة محلية',
        area: document.getElementById('newBizArea').value.trim() + '، شربين',
        tagline: document.getElementById('newBizTagline').value.trim(),
        rating: 5.0,
        phone: document.getElementById('newBizPhone').value.trim(),
        hours: '10:00 ص - 09:00 م',
        slots: ['10:00 ص', '12:00 م', '02:00 م', '04:00 م', '06:00 م', '08:00 م'],
        blocked_today: [],
        services: [{ id: 's-' + Date.now(), name: document.getElementById('newBizService').value.trim(), price: Number(document.getElementById('newBizPrice').value) || 100, duration: '30 د' }]
      };
      if (IS_LIVE) {
        payload.owner_id = currentUser.id;
        const { data, error } = await sb.from('businesses').insert(payload).select().single();
        if (error) { showToast('تعذر إضافة المشروع: ' + error.message); return; }
        businesses.unshift(data);
        ownerSelectedBiz = data.id;
      } else {
        const local = { ...payload, id: 'demo-' + Date.now() };
        businesses.unshift(local);
        ownerSelectedBiz = local.id;
        saveDemo();
      }
      document.getElementById('addBizForm').reset();
      document.getElementById('addBizModal').classList.add('hidden');
      showToast('تم إضافة المشروع بنجاح');
      renderAll();
    });

    // Install modal
    // زر التثبيت: يظهر بس لما المتصفح يعلن إن التطبيق قابل للتثبيت
    (function initInstall() {
      const btn = document.getElementById('installBtn');
      const hint = document.getElementById('iosInstallHint');
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      let deferredPrompt = null;

      if (isStandalone) { btn.style.display = 'none'; hint.style.display = 'none'; return; }

      window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        deferredPrompt = event;
        btn.style.display = 'inline-flex';
        hint.style.display = 'none';
      });

      window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        btn.style.display = 'none';
        hint.style.display = 'none';
        showToast('تم تثبيت التطبيق على جهازك');
      });

      btn.addEventListener('click', async () => {
        if (!deferredPrompt) { document.getElementById('installModal').classList.remove('hidden'); return; }
        deferredPrompt.prompt();
        try {
          const choice = await deferredPrompt.userChoice;
          deferredPrompt = null;
          btn.style.display = 'none';
          if (choice && choice.outcome === 'accepted') showToast('تم تثبيت التطبيق على جهازك');
        } catch (err) {
          deferredPrompt = null;
          btn.style.display = 'none';
        }
      });

      if (isIOS) hint.style.display = 'flex';
    })();
    document.getElementById('closeInstallModal').addEventListener('click', () => document.getElementById('installModal').classList.add('hidden'));
    document.getElementById('okInstallModal').addEventListener('click', () => document.getElementById('installModal').classList.add('hidden'));

    // Init
    (async function init() {
      renderBanner();
      if (IS_LIVE) {
        const { data } = await sb.auth.getSession();
        currentUser = data && data.session ? data.session.user : null;
        await fetchBusinesses();
      } else {
        loadDemo();
      }
      setTab('explore');
    })().then(hideBootSplash, hideBootSplash);
    })();
  

class TcHeader extends HTMLElement {
    connectedCallback() {
        const active = this.getAttribute('active') || '';
        const hasSearch = this.hasAttribute('search');
        const path = window.location.pathname || '';
        const isIt = document.documentElement.lang === 'it' || /(?:^|\/)it\//.test(path);
        const itPages = new Set([
            'about.html',
            'ecosystem.html',
            'run.html',
            'sidecamp.html',
            'usecases.html',
            'manifesto.html',
            'press.html',
            'legal.html',
        ]);

        const currentFile = (path.split('/').pop() || 'index.html');
        const assetBase = isIt ? '../' : '';
        const pageHref = (file) => {
            if (isIt) {
                return itPages.has(file) ? file : `../${file}`;
            }
            return file;
        };

        const langSwitchHref = isIt
            ? `../${itPages.has(currentFile) ? currentFile : 'index.html'}`
            : (itPages.has(currentFile) ? `it/${currentFile}` : 'it/about.html');
        const langSwitchLabel = isIt ? 'EN' : 'IT';
        const langSwitchTitle = isIt ? 'Switch to English' : 'Passa all\'italiano';

        const docsHref = isIt
            ? 'https://scobru.github.io/tunecamp/it/'
            : 'https://scobru.github.io/tunecamp/';

        const labels = isIt
            ? {
                searchPlaceholder: 'Cerca tracce e artisti',
                explore: 'Esplora',
                about: 'Panoramica',
                ecosystem: 'Ecosistema',
                run: 'Avvia Istanza',
                more: 'Altro',
                sidecamp: 'Sidecamp',
                networkGraph: 'Mappa Rete',
                player: 'Player',
                samples: 'Sample',
                usecases: 'Casi d\'Uso',
                manifesto: 'Manifesto',
                press: 'Press Kit',
                legal: 'Note Legali',
                docs: 'Documentazione',
                toggleTheme: 'Cambia tema',
                toggleMenu: 'Apri menu',
            }
            : {
                searchPlaceholder: 'Search tracks and artists',
                explore: 'Explore',
                about: 'Overview',
                ecosystem: 'Ecosystem',
                run: 'Run Instance',
                more: 'More',
                sidecamp: 'Sidecamp',
                networkGraph: 'Network Graph',
                player: 'Player',
                samples: 'Samples',
                usecases: 'Use Cases',
                manifesto: 'Manifesto',
                press: 'Press Kit',
                legal: 'Legal',
                docs: 'Docs',
                toggleTheme: 'Toggle theme',
                toggleMenu: 'Toggle mobile menu',
            };

        this.innerHTML = `
        <nav class="sticky top-0 left-0 w-full z-40 bg-black/70 backdrop-blur-lg border-b border-white/10">
            <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center gap-6 justify-between lg:justify-start">
                <a href="${pageHref('index.html')}" class="flex items-center gap-2 font-display font-bold text-lg shrink-0">
                    <img src="${assetBase}tunecamp.svg" alt="TuneCamp" class="w-7 h-7" />
                    <span class="text-white font-display">TuneCamp</span>
                </a>
                
                ${hasSearch ? `
                <div class="relative flex-1 max-w-md hidden lg:block">
                    <i class="fas fa-search absolute left-4 top-1/2 -translate-y-1/2 text-text-muted text-sm"></i>
                    <input type="text" id="searchInput" aria-label="${labels.searchPlaceholder}" placeholder="${labels.searchPlaceholder}" oninput="if(typeof filterTracks==='function') filterTracks(false)"
                        class="w-full bg-white/5 border border-white/10 rounded-full py-2 pl-10 pr-4 text-sm text-white focus:outline-none focus:border-primary/50 placeholder-text-muted" />
                </div>
                ` : ''}

                <div class="hidden lg:flex items-center gap-5 text-sm font-medium ml-auto">
                    <a href="${pageHref('index.html')}" class="${active === 'index' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white transition-colors'}">${labels.explore}</a>
                    <a href="${pageHref('about.html')}" class="${active === 'about' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white transition-colors'}">${labels.about}</a>
                    <a href="${pageHref('ecosystem.html')}" class="${active === 'ecosystem' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white transition-colors'}">${labels.ecosystem}</a>
                    <a href="${pageHref('run.html')}" class="${active === 'run' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white transition-colors'}">${labels.run}</a>
                    
                    <div class="relative" id="tcHeaderMoreContainer">
                        <button id="tcHeaderMoreBtn" type="button" class="text-text-muted hover:text-white transition-colors flex items-center gap-1">
                            ${labels.more} <i class="fas fa-chevron-down text-[10px]"></i>
                        </button>
                        <div id="tcHeaderMoreMenu" class="hidden absolute right-0 top-full mt-2 w-44 bg-black/95 backdrop-blur-lg border border-white/10 rounded-xl py-1 z-50 shadow-xl">
                            <a href="${pageHref('sidecamp.html')}" class="block px-4 py-2 text-xs ${active === 'sidecamp' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.sidecamp}</a>
                            <a href="${pageHref('network-graph.html')}" class="block px-4 py-2 text-xs ${active === 'network-graph' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.networkGraph}</a>
                            <a href="${pageHref('player.html')}" class="block px-4 py-2 text-xs ${active === 'player' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.player}</a>
                            <a href="${pageHref('samples.html')}" class="block px-4 py-2 text-xs ${active === 'samples' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.samples}</a>
                            <a href="${pageHref('usecases.html')}" class="block px-4 py-2 text-xs ${active === 'usecases' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.usecases}</a>
                            <a href="${pageHref('manifesto.html')}" class="block px-4 py-2 text-xs ${active === 'manifesto' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.manifesto}</a>
                            <a href="${pageHref('press.html')}" class="block px-4 py-2 text-xs ${active === 'press' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.press}</a>
                            <a href="${pageHref('legal.html')}" class="block px-4 py-2 text-xs ${active === 'legal' ? 'text-primary font-semibold' : 'text-text-muted hover:text-white hover:bg-white/5'}">${labels.legal}</a>
                        </div>
                    </div>

                    <a href="${docsHref}" target="_blank" rel="noopener" class="text-text-muted hover:text-white transition-colors">${labels.docs}</a>
                    <a href="${langSwitchHref}" title="${langSwitchTitle}" aria-label="${langSwitchTitle}" class="px-2 py-0.5 rounded-md border border-white/15 bg-white/5 text-xs font-mono text-text-muted hover:text-white hover:border-primary/50 transition-colors">${langSwitchLabel}</a>
                    <a href="https://github.com/scobru/tunecamp" target="_blank" rel="noopener" class="text-text-muted hover:text-white transition-colors"><i class="fab fa-github"></i></a>
                    <button type="button" onclick="if(typeof toggleTheme==='function') toggleTheme()" aria-label="${labels.toggleTheme}" class="text-text-muted hover:text-white transition-colors w-8 h-8 flex items-center justify-center">
                        <i data-theme-icon class="fas fa-sun text-sm"></i>
                    </button>
                </div>

                <button type="button" id="tcMobileNavToggle" aria-label="${labels.toggleMenu}" class="lg:hidden text-text-muted hover:text-white p-2">
                    <i class="fas fa-bars text-lg"></i>
                </button>
            </div>

            <div id="tcMobileMenu" class="hidden lg:hidden border-t border-white/10 bg-black/95 px-4 py-3 space-y-2">
                <a href="${pageHref('index.html')}" class="block py-2 text-sm ${active === 'index' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.explore}</a>
                <a href="${pageHref('about.html')}" class="block py-2 text-sm ${active === 'about' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.about}</a>
                <a href="${pageHref('ecosystem.html')}" class="block py-2 text-sm ${active === 'ecosystem' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.ecosystem}</a>
                <a href="${pageHref('run.html')}" class="block py-2 text-sm ${active === 'run' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.run}</a>
                <a href="${pageHref('sidecamp.html')}" class="block py-2 text-sm ${active === 'sidecamp' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.sidecamp}</a>
                <a href="${pageHref('network-graph.html')}" class="block py-2 text-sm ${active === 'network-graph' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.networkGraph}</a>
                <a href="${pageHref('player.html')}" class="block py-2 text-sm ${active === 'player' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.player}</a>
                <a href="${pageHref('samples.html')}" class="block py-2 text-sm ${active === 'samples' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.samples}</a>
                <a href="${pageHref('usecases.html')}" class="block py-2 text-sm ${active === 'usecases' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.usecases}</a>
                <a href="${pageHref('manifesto.html')}" class="block py-2 text-sm ${active === 'manifesto' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.manifesto}</a>
                <a href="${pageHref('press.html')}" class="block py-2 text-sm ${active === 'press' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.press}</a>
                <a href="${pageHref('legal.html')}" class="block py-2 text-sm ${active === 'legal' ? 'text-primary font-semibold' : 'text-text-muted'}">${labels.legal}</a>
                <div class="pt-2 border-t border-white/10 flex items-center justify-between">
                    <a href="${docsHref}" target="_blank" rel="noopener" class="text-xs text-text-muted">${labels.docs}</a>
                    <div class="flex items-center gap-4">
                        <a href="${langSwitchHref}" title="${langSwitchTitle}" class="text-xs font-mono text-primary font-semibold">${langSwitchLabel}</a>
                        <a href="https://github.com/scobru/tunecamp" target="_blank" rel="noopener" class="text-xs text-text-muted"><i class="fab fa-github"></i> GitHub</a>
                    </div>
                </div>
            </div>
        </nav>
        `;

        const moreBtn = this.querySelector('#tcHeaderMoreBtn');
        const moreMenu = this.querySelector('#tcHeaderMoreMenu');
        if (moreBtn && moreMenu) {
            moreBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                moreMenu.classList.toggle('hidden');
            });
            document.addEventListener('click', (e) => {
                if (!moreMenu.contains(e.target) && e.target !== moreBtn) {
                    moreMenu.classList.add('hidden');
                }
            });
        }

        const mobileBtn = this.querySelector('#tcMobileNavToggle');
        const mobileMenu = this.querySelector('#tcMobileMenu');
        if (mobileBtn && mobileMenu) {
            mobileBtn.addEventListener('click', () => {
                mobileMenu.classList.toggle('hidden');
            });
        }
    }
}

customElements.define('tc-header', TcHeader);

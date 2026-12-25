(function (global) {
  'use strict';

  /**
   * Build a sing-box JSON configuration from a parsed server object and app settings.
   * Supports VLESS (Reality, Vision, TLS, WS, gRPC, HTTPUpgrade), VMess, Trojan,
   * Shadowsocks, Hysteria2, and Socks.
   */
  function buildSingBoxConfig(server, settings, options) {
    const opts = options || {};
    const cfg = (server && server.config) || {};
    const appSettings = settings || {};
    const inboundsCfg = appSettings.inbounds || {};
    const vpnCfg = appSettings.vpn || {};
    const routingCfg = appSettings.routing || {};
    const tunnelCfg = appSettings.tunnel || {};

    const platform = opts.platform || 'pc'; // 'pc' | 'android'
    const mode = opts.mode || (tunnelCfg.xrayTun ? 'tun' : 'proxy');
    const mixedPort = parseInt(inboundsCfg.socksPort, 10) || 10808;
    const clashPort = parseInt(opts.clashPort, 10) || 9090;

    const allServers = Array.isArray(opts.allServers) && opts.allServers.length > 0
      ? opts.allServers
      : (server ? [server] : []);

    // 1. Outbounds for all servers + selector 'proxy'
    const serverOutbounds = [];
    const selectorTags = [];
    for (const s of allServers) {
      if (!s || !s.config || !s.config.address) continue;
      const tag = s.id || `srv-${selectorTags.length}`;
      const ob = buildServerOutbound(s.config, s);
      ob.tag = tag;
      serverOutbounds.push(ob);
      selectorTags.push(tag);
    }

    const selectedTag = (server && server.id && selectorTags.includes(server.id))
      ? server.id
      : (selectorTags[0] || 'direct');

    const proxySelector = {
      type: 'selector',
      tag: 'proxy',
      outbounds: selectorTags.length > 0 ? selectorTags : ['direct'],
      default: selectedTag
    };

    // 2. Inbounds
    const inbounds = [];
    const ANDROID_TUN_STACK = 'gvisor'; // gvisor works reliably on Android VpnService including reconnects
    if (mode === 'tun') {
      const tunInbound = {
        type: 'tun',
        tag: 'tun-in',
        address: (platform !== 'android' && vpnCfg.enableIPv6)
          ? ['172.19.0.1/30', 'fdfe:dcba:9876::1/126']
          : ['172.19.0.1/30'],
        mtu: platform === 'android' ? 1420 : 1500,
        auto_route: true,
        strict_route: platform !== 'android',
        stack: platform === 'android' ? ANDROID_TUN_STACK : 'gvisor'
      };
      if (platform !== 'android') {
        tunInbound.interface_name = 'shadow-tun';
      }
      inbounds.push(tunInbound);
    }

    if (platform !== 'android' || mode !== 'tun') {
      inbounds.push({
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: mixedPort
      });
    }

    // 3. DNS (sing-box 1.12+ / 1.14+ typed DNS server format)
    const activeProf = Array.isArray(routingCfg.profiles)
      ? (routingCfg.profiles.find((p) => p && p.name === routingCfg.activeProfile) || null)
      : null;
    const globalProxy = Boolean(activeProf && activeProf.globalProxy);
    const useFakeDns = Boolean(activeProf && activeProf.fakeDns);

    const parseRuleLinesToMatchers = (rawText) => {
      const domain = [];
      const domain_suffix = [];
      const domain_keyword = [];
      const ip_cidr = [];
      const lines = String(rawText || '').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const lower = line.toLowerCase();
        if (lower.startsWith('geosite:') || lower.startsWith('geoip:')) {
          const tag = lower.split(':')[1] || '';
          if (tag === 'ru' || tag === 'category-ru') {
            if (!domain_suffix.includes('.ru')) domain_suffix.push('.ru');
            if (!domain_suffix.includes('.xn--p1ai')) domain_suffix.push('.xn--p1ai');
          }
          continue; // sing-box 1.12+ does not load legacy geosite.dat/geoip.dat
        }
        if (lower.startsWith('domain:') || lower.startsWith('full:')) {
          const v = line.slice(line.indexOf(':') + 1).trim();
          if (v) domain.push(v);
        } else if (lower.startsWith('domain_suffix:') || lower.startsWith('suffix:')) {
          const v = line.slice(line.indexOf(':') + 1).trim();
          if (v) domain_suffix.push(v);
        } else if (lower.startsWith('domain_keyword:') || lower.startsWith('keyword:')) {
          const v = line.slice(line.indexOf(':') + 1).trim();
          if (v) domain_keyword.push(v);
        } else if (/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(line) || (line.includes(':') && line.includes('/'))) {
          ip_cidr.push(line.includes('/') ? line : `${line}/32`);
        } else if (line.startsWith('.')) {
          domain_suffix.push(line);
        } else {
          domain_suffix.push(line);
        }
      }
      const matcher = {};
      if (domain.length) matcher.domain = domain;
      if (domain_suffix.length) matcher.domain_suffix = domain_suffix;
      if (domain_keyword.length) matcher.domain_keyword = domain_keyword;
      if (ip_cidr.length) matcher.ip_cidr = ip_cidr;
      return Object.keys(matcher).length > 0 ? matcher : null;
    };

    const directDomains = [];
    for (const s of allServers) {
      const addr = String(s?.config?.address || '').trim();
      const addrIsIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(addr) || addr.includes(':');
      if (addr && !addrIsIp && !directDomains.includes(addr)) {
        directDomains.push(addr);
      }
    }
    const useLocalDns = Boolean(vpnCfg.localDns);
    const isValidIpv4 = (ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(String(ip || '').trim());

    const buildRemoteDnsServer = () => {
      const rType = activeProf?.remoteDnsType || 'DoU';
      const rDomain = String(activeProf?.remoteDnsDomain || '').trim().replace(/^https?:\/\//i, '').split('/')[0];
      const rIp = String(activeProf?.remoteDnsIp || '').trim();
      if (rType === 'DoH' && rDomain) {
        return {
          type: 'https',
          tag: 'dns-remote',
          server: rDomain,
          path: '/dns-query',
          detour: 'proxy'
        };
      }
      return {
        type: 'udp',
        tag: 'dns-remote',
        server: isValidIpv4(rIp) ? rIp : '1.1.1.1',
        detour: 'proxy'
      };
    };

    const buildLocalDnsServer = () => {
      const lType = activeProf?.localDnsType || 'UDP';
      const lDomain = String(activeProf?.localDnsDomain || '').trim().replace(/^https?:\/\//i, '').split('/')[0];
      const lIp = String(activeProf?.localDnsIp || '').trim();
      if (lType === 'DoH' && lDomain) {
        return {
          type: 'https',
          tag: 'dns-direct',
          server: lDomain,
          path: '/dns-query'
        };
      }
      if (isValidIpv4(lIp)) {
        return {
          type: 'udp',
          tag: 'dns-direct',
          server: lIp
        };
      }
      if (useLocalDns && platform !== 'android') {
        return { type: 'local', tag: 'dns-direct' };
      }
      return {
        type: 'udp',
        tag: 'dns-direct',
        server: '77.88.8.8'
      };
    };

    const dnsServers = [buildRemoteDnsServer(), buildLocalDnsServer()];
    const dnsRules = [];
    if (directDomains.length > 0) {
      dnsRules.push({
        domain: directDomains,
        server: 'dns-direct'
      });
    }
    const directRuleMatcher = (!globalProxy && activeProf && activeProf.rules)
      ? parseRuleLinesToMatchers(activeProf.rules.direct)
      : null;
    if (directRuleMatcher) {
      const dnsDirectRule = { server: 'dns-direct' };
      if (directRuleMatcher.domain) dnsDirectRule.domain = directRuleMatcher.domain;
      if (directRuleMatcher.domain_suffix) dnsDirectRule.domain_suffix = directRuleMatcher.domain_suffix;
      if (directRuleMatcher.domain_keyword) dnsDirectRule.domain_keyword = directRuleMatcher.domain_keyword;
      if (dnsDirectRule.domain || dnsDirectRule.domain_suffix || dnsDirectRule.domain_keyword) {
        dnsRules.push(dnsDirectRule);
      }
    }
    if (useFakeDns) {
      dnsServers.push({
        type: 'fakeip',
        tag: 'dns-fakeip',
        inet4_range: '198.18.0.0/15'
      });
      dnsRules.push({
        query_type: ['A', 'AAAA'],
        server: 'dns-fakeip'
      });
    }

    const dnsStrategy = (activeProf?.domainStrategy === 'IPv4 Only' || activeProf?.domainStrategy === 'IPOnDemand')
      ? 'ipv4_only'
      : (activeProf?.domainStrategy === 'Prefer IPv6')
        ? 'prefer_ipv6'
        : (vpnCfg.enableIPv6 ? 'prefer_ipv4' : 'ipv4_only');

    const dns = {
      servers: dnsServers,
      rules: dnsRules,
      final: 'dns-remote',
      strategy: dnsStrategy
    };

    // 4. Route rules (hijack DNS, reject QUIC/disabled IPv6, and bypass LAN before sniffing to save CPU)
    const routeRules = [
      {
        protocol: 'dns',
        action: 'hijack-dns'
      },
      {
        network: 'udp',
        port: 443,
        action: 'reject'
      },
      {
        ip_is_private: true,
        outbound: 'direct'
      }
    ];
    if (!vpnCfg.enableIPv6) {
      routeRules.push({
        ip_cidr: ['::/0'],
        action: 'reject'
      });
    }

    const parsedProfileRules = [];
    let hasDomainRules = false;
    if (!globalProxy && activeProf && activeProf.rules) {
      const orderParts = String(activeProf.order || 'block → direct → proxy')
        .split('→')
        .map((s) => s.trim().toLowerCase());
      const ruleOrder = orderParts.length === 3 ? orderParts : ['block', 'direct', 'proxy'];
      for (const kind of ruleOrder) {
        const m = parseRuleLinesToMatchers(activeProf.rules[kind]);
        if (!m) continue;
        if (m.domain || m.domain_suffix || m.domain_keyword) {
          hasDomainRules = true;
        }
        if (kind === 'block') {
          parsedProfileRules.push({ ...m, action: 'reject' });
        } else if (kind === 'direct') {
          parsedProfileRules.push({ ...m, outbound: 'direct' });
        } else if (kind === 'proxy') {
          parsedProfileRules.push({ ...m, outbound: 'proxy' });
        }
      }
    }

    if (vpnCfg.sniffing !== false && !globalProxy && hasDomainRules) {
      routeRules.push({
        action: 'sniff',
        sniffer: ['http', 'tls']
      });
    }
    if (parsedProfileRules.length > 0) {
      routeRules.push(...parsedProfileRules);
    }

    if (routingCfg.mode === 'Direct' && !globalProxy) {
      routeRules.push({
        outbound: 'direct'
      });
    }

    const route = {
      rules: routeRules,
      final: (routingCfg.mode === 'Direct' && !globalProxy) ? 'direct' : 'proxy',
      auto_detect_interface: platform !== 'android',
      default_domain_resolver: 'dns-direct'
    };

    return {
      log: {
        level: 'error',
        timestamp: false,
        disabled: true
      },
      dns,
      inbounds,
      outbounds: [
        proxySelector,
        ...serverOutbounds,
        { type: 'direct', tag: 'direct' }
      ],
      route,
      experimental: {
        clash_api: {
          external_controller: `127.0.0.1:${clashPort}`,
          default_mode: 'rule'
        }
      }
    };
  }

  function buildServerOutbound(cfg, server) {
    const proto = String(cfg.protocol || (server && server.proto) || 'VLESS').toLowerCase();
    const address = String(cfg.address || '').trim();
    const port = parseInt(cfg.port, 10) || 443;

    const outbound = {
      tag: 'proxy',
      server: address,
      server_port: port,
      connect_timeout: '10s'
    };

    if (proto.includes('vmess')) {
      outbound.type = 'vmess';
      outbound.uuid = String(cfg.uuid || '').trim();
      outbound.security = String(cfg.security || 'auto').trim() || 'auto';
      outbound.alter_id = parseInt(cfg.alterId, 10) || 0;
    } else if (proto.includes('trojan')) {
      outbound.type = 'trojan';
      outbound.password = String(cfg.uuid || cfg.password || '').trim();
    } else if (proto.includes('shadowsocks') || proto === 'ss') {
      outbound.type = 'shadowsocks';
      outbound.method = String(cfg.security || cfg.method || 'aes-256-gcm').trim();
      outbound.password = String(cfg.uuid || cfg.password || '').trim();
    } else if (proto.includes('hysteria')) {
      outbound.type = 'hysteria2';
      outbound.password = String(cfg.uuid || cfg.password || '').trim();
    } else if (proto.includes('socks')) {
      outbound.type = 'socks';
      if (cfg.uuid) outbound.password = String(cfg.uuid).trim();
    } else {
      // Default: VLESS
      outbound.type = 'vless';
      outbound.uuid = String(cfg.uuid || '').trim();
      const flowVal = String(cfg.flow || '').trim();
      if (flowVal && !['none', 'не выбрано', 'null'].includes(flowVal.toLowerCase())) {
        outbound.flow = flowVal;
      }
    }

    // TLS / Reality
    const tlsMode = String(cfg.tls || 'none').toLowerCase();
    if (tlsMode === 'tls' || tlsMode === 'reality') {
      const sniName = String(cfg.sni || address).trim();
      const sniIsIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(sniName);
      const tlsObj = {
        enabled: true,
        server_name: sniName,
        insecure: Boolean(cfg.allowInsecure) || (tlsMode === 'tls' && sniIsIp)
      };

      if (cfg.fp || tlsMode === 'reality') {
        tlsObj.utls = {
          enabled: true,
          fingerprint: String(cfg.fp || 'chrome').trim()
        };
      }

      if (tlsMode === 'reality') {
        tlsObj.reality = {
          enabled: true,
          public_key: String(cfg.pbk || '').trim(),
          short_id: String(cfg.sid || '').trim()
        };
      }

      outbound.tls = tlsObj;
    }

    // Transport (tcp, ws, grpc, httpupgrade)
    const net = String(cfg.network || 'tcp').toLowerCase();
    if (net === 'ws') {
      outbound.transport = {
        type: 'ws',
        path: String(cfg.path || '/').trim() || '/',
        headers: cfg.host ? { Host: String(cfg.host).trim() } : undefined
      };
    } else if (net === 'grpc') {
      outbound.transport = {
        type: 'grpc',
        service_name: String(cfg.serviceName || cfg.path || '').trim()
      };
    } else if (net === 'httpupgrade' || net === 'xhttp') {
      outbound.transport = {
        type: 'httpupgrade',
        path: String(cfg.path || '/').trim() || '/',
        host: cfg.host ? String(cfg.host).trim() : undefined
      };
    }

    return outbound;
  }

  global.ShadowConfigBuilder = {
    buildSingBoxConfig,
    buildServerOutbound
  };
})(window);

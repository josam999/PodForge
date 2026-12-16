package com.podforge.app;

import java.util.Locale;

/**
 * The one line that keeps a foreign page out of this WebView.
 *
 * <p>This class deliberately does not use android.net.Uri. Android's parser and
 * Chromium's parser do not agree on what a URL says: Chromium treats a backslash
 * as a slash inside the authority, so {@code https://evil.example\@site/} is a
 * request to evil.example with the path {@code /@site/}, while Android's
 * {@code Uri.getHost()} reads the text after the {@code @} and answers
 * {@code site}. A check built on one parser and a load performed by the other is
 * exactly how a foreign page ends up holding this bridge.
 *
 * <p>So the authority is read here, from the raw string, once, with no
 * library parsing: it must be the one host, spelled in ASCII, with no userinfo,
 * no port, no percent-escapes and no backslash anywhere in the URL, and the path
 * must stay inside the site directory with no dot segment and no escape that
 * could spell one.
 *
 * <p>Kept free of Android types on purpose so the same file can be compiled and
 * driven by a plain JVM test.
 */
public final class SiteUrl {

    private static final String SITE_HOST = "josam999.github.io";
    private static final String SITE_PATH = "/PodForge/";

    private SiteUrl() { }

    /** True only for an https URL that is this site's directory on this one host. */
    public static boolean allowed(String raw) {
        if (raw == null) return false;
        final int n = raw.length();
        if (n < 9) return false;
        if (!raw.regionMatches(true, 0, "https://", 0, 8)) return false;

        /* nothing that a second parser could read differently: no backslash, no
           control character, no whitespace, no non-ASCII. A Cyrillic or
           full-width character cannot survive this pass, so a homograph host is
           out before any comparison happens. */
        for (int i = 0; i < n; i++) {
            char c = raw.charAt(i);
            if (c == '\\' || c <= 0x20 || c >= 0x7f) return false;
        }

        /* authority = the raw text between "https://" and the first / ? # */
        int start = 8;
        int end = n;
        for (int i = start; i < n; i++) {
            char c = raw.charAt(i);
            if (c == '/' || c == '?' || c == '#') { end = i; break; }
        }
        if (end <= start) return false;
        String authority = raw.substring(start, end);
        /* userinfo, port and percent-escapes are all ways to write something
           other than the bare host, so none of them is allowed to appear */
        if (authority.indexOf('@') >= 0) return false;
        if (authority.indexOf(':') >= 0) return false;
        if (authority.indexOf('%') >= 0) return false;
        /* exact spelling only: a trailing dot, a homograph or any other
           near-miss is not this host as far as this check is concerned */
        String host = authority.toLowerCase(Locale.ROOT);
        if (!SITE_HOST.equals(host)) return false;

        /* path = from the authority end up to the first ? or # */
        int pathEnd = n;
        for (int i = end; i < n; i++) {
            char c = raw.charAt(i);
            if (c == '?' || c == '#') { pathEnd = i; break; }
        }
        String path = raw.substring(end, pathEnd);
        if (path.isEmpty()) path = "/";
        if (!path.equals("/PodForge") && !path.startsWith(SITE_PATH)) return false;
        /* ".." climbs out of the directory, and %2e / %2f are the same climb
           spelled so a parser that decodes them later still lands outside */
        if (path.contains("..")) return false;
        if (path.indexOf('%') >= 0) return false;
        return true;
    }
}

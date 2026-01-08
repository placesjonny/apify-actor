/**
 * Swedish Company Enricher - Apify Actor
 * 
 * Enriches Swedish companies with:
 * - Company info from Allabolag (VD, Styrelseordförande, Verksamhetsbeskrivning)
 * - Phone numbers from Merinfo/Mrkoll if company has no phone
 * 
 * Input: Array of org numbers or Allabolag URLs
 * Output: Enriched company data with contact details
 */

import { Actor } from 'apify';
import { PuppeteerCrawler, RequestQueue } from 'crawlee';

await Actor.init();

// Get input
const input = await Actor.getInput() ?? {};
const {
    orgNumbers = [],           // Array of org numbers like ["5560747551", "5590705058"]
    allabolagUrls = [],        // Or direct URLs
    lookupPersonPhone = true,  // Whether to lookup person phone if company has none
    maxConcurrency = 2,        // Keep low to avoid blocks
    delayMs = 2000,            // Delay between requests
} = input;

// Build start URLs from org numbers
const startUrls = [];

for (const orgNr of orgNumbers) {
    const cleaned = orgNr.replace(/[-\s]/g, '');
    startUrls.push({
        url: `https://www.allabolag.se/${cleaned}`,
        userData: { type: 'company', orgNumber: cleaned }
    });
}

for (const url of allabolagUrls) {
    const orgMatch = url.match(/(\d{10})/);
    startUrls.push({
        url,
        userData: { type: 'company', orgNumber: orgMatch ? orgMatch[1] : '' }
    });
}

if (startUrls.length === 0) {
    console.log('No org numbers or URLs provided. Please add orgNumbers or allabolagUrls to input.');
    await Actor.exit();
}

console.log(`Starting enrichment for ${startUrls.length} companies...`);

// Store for results
const results = new Map();

// Request queue for dynamic URL additions
const requestQueue = await RequestQueue.open();

// Add initial URLs
for (const req of startUrls) {
    await requestQueue.addRequest(req);
}

const crawler = new PuppeteerCrawler({
    requestQueue,
    maxConcurrency,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 120,
    
    launchContext: {
        launchOptions: {
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
        },
    },

    preNavigationHooks: [
        async ({ page }) => {
            // Set Swedish locale
            await page.setExtraHTTPHeaders({
                'Accept-Language': 'sv-SE,sv;q=0.9,en;q=0.8',
            });
        },
    ],

    async requestHandler({ request, page, log }) {
        const { type, orgNumber, personName, companyData } = request.userData;

        // Add delay between requests
        await new Promise(r => setTimeout(r, delayMs));

        if (type === 'company') {
            log.info(`Processing company: ${orgNumber}`);
            
            try {
                // Wait for page to load
                await page.waitForSelector('h1', { timeout: 15000 });

                const data = await page.evaluate(() => {
                    const result = {
                        companyName: '',
                        orgNumber: '',
                        phone: '',
                        address: '',
                        verksamhetsbeskrivning: '',
                        vd: '',
                        styrelseordforande: '',
                        styrelseledamoter: [],
                        mainPerson: '',
                    };

                    // Company name from h1
                    const h1 = document.querySelector('h1');
                    if (h1) result.companyName = h1.textContent.trim();

                    // Phone - look for tel: links or phone patterns
                    const phoneLink = document.querySelector('a[href^="tel:"]');
                    if (phoneLink) {
                        result.phone = phoneLink.textContent.trim();
                    }

                    // Address
                    const addressEl = document.querySelector('[class*="address"], [class*="adress"]');
                    if (addressEl) result.address = addressEl.textContent.trim();

                    // Get all text content for verksamhetsbeskrivning
                    const allText = document.body.innerText;
                    
                    // Look for verksamhetsbeskrivning section
                    const verksamhetMatch = allText.match(/Verksamhetsbeskrivning[:\s]*([^\n]+)/i);
                    if (verksamhetMatch) {
                        result.verksamhetsbeskrivning = verksamhetMatch[1].trim().substring(0, 500);
                    }

                    // Extract board members from tables or lists
                    const rows = document.querySelectorAll('table tr, [class*="befattning"]');
                    rows.forEach(row => {
                        const text = row.textContent.toLowerCase();
                        const nameEl = row.querySelector('a[href*="/befattning/"], a[href*="/person/"]');
                        const name = nameEl ? nameEl.textContent.trim() : '';

                        if (name) {
                            if (text.includes('verkställande direktör') || (text.includes('vd') && !text.includes('ledamot'))) {
                                if (!result.vd) result.vd = name;
                            } else if (text.includes('ordförande') && !text.includes('vice')) {
                                if (!result.styrelseordforande) result.styrelseordforande = name;
                            } else if (text.includes('ledamot')) {
                                if (!result.styrelseledamoter.includes(name)) {
                                    result.styrelseledamoter.push(name);
                                }
                            }
                        }
                    });

                    // Determine main person (VD > Ordförande > First ledamot)
                    result.mainPerson = result.vd || result.styrelseordforande || result.styrelseledamoter[0] || '';

                    return result;
                });

                data.orgNumber = orgNumber;
                data.personPhone = '';
                data.personPhoneSource = '';

                // If no company phone and we have a main person, look them up
                if (lookupPersonPhone && !data.phone && data.mainPerson) {
                    log.info(`No company phone for ${orgNumber}, will lookup: ${data.mainPerson}`);
                    
                    // Add Merinfo lookup request
                    const searchName = encodeURIComponent(data.mainPerson);
                    await requestQueue.addRequest({
                        url: `https://www.merinfo.se/search?q=${searchName}`,
                        userData: {
                            type: 'merinfo_search',
                            personName: data.mainPerson,
                            orgNumber,
                            companyData: data,
                        }
                    });
                } else {
                    // Save result directly
                    results.set(orgNumber, data);
                    await Actor.pushData(data);
                }

            } catch (error) {
                log.error(`Error processing ${orgNumber}: ${error.message}`);
                results.set(orgNumber, {
                    orgNumber,
                    error: error.message,
                });
                await Actor.pushData({ orgNumber, error: error.message });
            }
        }

        else if (type === 'merinfo_search') {
            log.info(`Searching Merinfo for: ${personName}`);

            try {
                await page.waitForSelector('body', { timeout: 10000 });

                const personUrl = await page.evaluate((targetName) => {
                    // Find person links in search results
                    const links = document.querySelectorAll('a[href*="/person/"]');
                    for (const link of links) {
                        const linkText = link.textContent.toLowerCase();
                        const targetLower = targetName.toLowerCase();
                        // Check if name matches (at least first and last name)
                        const targetParts = targetLower.split(' ');
                        const matchCount = targetParts.filter(part => linkText.includes(part)).length;
                        if (matchCount >= 2) {
                            return link.href;
                        }
                    }
                    return null;
                }, personName);

                if (personUrl) {
                    await requestQueue.addRequest({
                        url: personUrl,
                        userData: {
                            type: 'merinfo_person',
                            personName,
                            orgNumber,
                            companyData,
                        }
                    });
                } else {
                    // Try Mrkoll instead
                    const searchName = encodeURIComponent(personName);
                    await requestQueue.addRequest({
                        url: `https://www.mrkoll.se/resultat/?namn=${searchName}`,
                        userData: {
                            type: 'mrkoll_search',
                            personName,
                            orgNumber,
                            companyData,
                        }
                    });
                }

            } catch (error) {
                log.warning(`Merinfo search failed for ${personName}: ${error.message}`);
                // Save without phone
                results.set(orgNumber, companyData);
                await Actor.pushData(companyData);
            }
        }

        else if (type === 'merinfo_person') {
            log.info(`Extracting phone from Merinfo for: ${personName}`);

            try {
                await page.waitForSelector('body', { timeout: 10000 });

                const phone = await page.evaluate(() => {
                    // Look for phone number patterns
                    const phonePatterns = [
                        /(?:tel|telefon|mobil)[:\s]*([0-9\s\-]+)/i,
                        /(\+46[0-9\s\-]+)/,
                        /(07[0-9]{1,2}[\s\-]?[0-9]{2,3}[\s\-]?[0-9]{2,4})/,
                        /(0[1-9][0-9][\s\-]?[0-9]{2,3}[\s\-]?[0-9]{2,4})/,
                    ];

                    const text = document.body.innerText;
                    for (const pattern of phonePatterns) {
                        const match = text.match(pattern);
                        if (match) {
                            return match[1].replace(/[\s\-]/g, '').trim();
                        }
                    }

                    // Also check for tel: links
                    const telLink = document.querySelector('a[href^="tel:"]');
                    if (telLink) {
                        return telLink.href.replace('tel:', '').trim();
                    }

                    return '';
                });

                companyData.personPhone = phone;
                companyData.personPhoneSource = phone ? 'merinfo' : '';
                
                results.set(orgNumber, companyData);
                await Actor.pushData(companyData);

            } catch (error) {
                log.warning(`Merinfo person page failed: ${error.message}`);
                results.set(orgNumber, companyData);
                await Actor.pushData(companyData);
            }
        }

        else if (type === 'mrkoll_search') {
            log.info(`Searching Mrkoll for: ${personName}`);

            try {
                await page.waitForSelector('body', { timeout: 10000 });

                const personData = await page.evaluate((targetName) => {
                    const targetLower = targetName.toLowerCase();
                    const targetParts = targetLower.split(' ').filter(p => p.length > 2);

                    // Look for person entries with phone numbers
                    const entries = document.querySelectorAll('[class*="person"], [class*="result"], tr, li');
                    
                    for (const entry of entries) {
                        const text = entry.textContent.toLowerCase();
                        const matchCount = targetParts.filter(part => text.includes(part)).length;
                        
                        if (matchCount >= 2) {
                            // Found a match, look for phone
                            const phoneMatch = entry.textContent.match(/(07[0-9]{1,2}[\s\-]?[0-9]{2,3}[\s\-]?[0-9]{2,4})/);
                            if (phoneMatch) {
                                return phoneMatch[1].replace(/[\s\-]/g, '');
                            }
                        }
                    }

                    return '';
                }, personName);

                companyData.personPhone = personData;
                companyData.personPhoneSource = personData ? 'mrkoll' : '';

                results.set(orgNumber, companyData);
                await Actor.pushData(companyData);

            } catch (error) {
                log.warning(`Mrkoll search failed: ${error.message}`);
                results.set(orgNumber, companyData);
                await Actor.pushData(companyData);
            }
        }
    },

    failedRequestHandler({ request, log }) {
        log.error(`Request failed: ${request.url}`);
    },
});

await crawler.run();

console.log(`\nFinished! Processed ${results.size} companies.`);

await Actor.exit();

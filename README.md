# Swedish Company Enricher - Apify Actor

Enriches Swedish companies with board member info and phone numbers.

## What it does

1. **Scrapes Allabolag.se** for each org number:
   - Company name
   - VD (CEO)
   - Styrelseordförande (Chairman)
   - Styrelseledamöter (Board members)
   - Verksamhetsbeskrivning (Business description)
   - Company phone number

2. **If no company phone** and `lookupPersonPhone` is enabled:
   - Searches **Merinfo.se** for the VD/Ordförande
   - If not found, tries **Mrkoll.se**
   - Extracts their phone number

## Output fields

| Field | Description |
|-------|-------------|
| `orgNumber` | Organization number |
| `companyName` | Company name |
| `phone` | Company phone (from Allabolag) |
| `address` | Company address |
| `verksamhetsbeskrivning` | Business description |
| `vd` | VD / CEO name |
| `styrelseordforande` | Chairman name |
| `styrelseledamoter` | Array of board member names |
| `mainPerson` | Primary contact (VD > Ordförande > Ledamot) |
| `personPhone` | Phone number of main person (if company has none) |
| `personPhoneSource` | Source of person phone ("merinfo" or "mrkoll") |

## How to deploy to Apify

### Option 1: Apify Console (easiest)

1. Go to [Apify Console](https://console.apify.com)
2. Click **Actors** → **Create new**
3. Choose **Start from scratch**
4. Copy the contents of each file into the web editor:
   - `src/main.js` → Source code
   - `package.json` → package.json tab
   - `input_schema.json` → Input tab
   - `Dockerfile` → Dockerfile tab
5. Click **Build**
6. Once built, go to **Input** and add your org numbers
7. Click **Start**

### Option 2: Apify CLI

```bash
# Install Apify CLI
npm install -g apify-cli

# Login to Apify
apify login

# Navigate to this folder
cd apify-actor

# Push to Apify
apify push
```

## Example input

```json
{
    "orgNumbers": [
        "5560747551",
        "5590705058",
        "5561828459",
        "5565475489"
    ],
    "lookupPersonPhone": true,
    "maxConcurrency": 2,
    "delayMs": 2000
}
```

## Example output

```json
{
    "orgNumber": "5560747551",
    "companyName": "IKEA of Sweden AB",
    "phone": "0476-64 85 00",
    "address": "Tulpanvägen 8, 343 34 Älmhult",
    "verksamhetsbeskrivning": "Bolaget ska bedriva utveckling...",
    "vd": "Lena Fredrika Inger",
    "styrelseordforande": "Jon Petter Ola Abrahamsson Ring",
    "styrelseledamoter": ["Mary Anne-Lie Gunilla Dahl", "Karl Henrik Göran Elm"],
    "mainPerson": "Lena Fredrika Inger",
    "personPhone": "",
    "personPhoneSource": ""
}
```

## Cost estimate

- ~150 companies with phone lookup: approximately $3-5 in Apify credits
- Without phone lookup: approximately $1.50-2

## Tips

- Start with 5-10 companies to test
- Keep `maxConcurrency` at 2 to avoid being blocked
- Export results as CSV/Excel from Apify's Dataset tab

## Troubleshooting

**Getting blocked?**
- Increase `delayMs` to 3000-5000
- Reduce `maxConcurrency` to 1
- Enable residential proxies in Apify

**Missing data?**
- Some companies may have limited public information
- Check the Allabolag page manually to verify data availability

# CampusBite — College Canteen Food Ordering System (AWS Serverless)

A complete serverless college canteen ordering application built on **9 managed AWS services** in `ap-south-1` (Mumbai), matching the project architecture and 4-week plan.

## Live Deployment (`ap-south-1` Mumbai)

- **Live Website (Amazon S3):** http://canteen-web-992483131342-ap-south-1.s3-website.ap-south-1.amazonaws.com
- **API Base URL (API Gateway):** `https://wb6lv7vhdb.execute-api.ap-south-1.amazonaws.com/prod`

---

## Do You Need AWS Account Access?

- **To test & preview the app right now (Local Demo Mode): NO.**
  You can open [`frontend/index.html`](frontend/index.html) in any browser (or run [`preview-local.ps1`](preview-local.ps1)) and test the entire **Student → Kitchen Staff → Admin** workflow immediately. Everything (Cognito roles, DynamoDB Menu/Orders, S3 image uploads, and SNS email logs) is simulated locally in `localStorage`.
- **To deploy to the cloud and present the live AWS Console in your viva: YES.**
  You will need an **AWS account** (Free Tier / new account credits cover this demo at virtually ₹0 cost; set an AWS Budgets alert for `$1` in Week 1).

---

## Project Structure

```text
college-canteen-aws/
├── template.yaml               # AWS SAM / CloudFormation template (all 9 AWS services)
├── deploy-cli.ps1              # 1-command AWS CLI deploy, seed, & S3 upload script
├── deploy.ps1                  # 1-command SAM CLI build, deploy, seed, & S3 upload script
├── preview-local.ps1           # Zero-dependency local HTTP server for Windows PowerShell
├── backend/                    # Python 3.12 Lambda functions (zero external pip deps)
│   ├── common.py               # Cognito JWT group checks, CORS headers, DynamoDB helpers
│   ├── get_menu.py             # GET /menu
│   ├── manage_menu.py          # POST, PUT, DELETE /menu and /menu/{id} (Admin)
│   ├── get_upload_url.py       # POST /menu/upload-url -> S3 presigned PUT URL (Admin)
│   ├── place_order.py          # POST /orders -> server-side pricing, token #A001, SNS alert
│   ├── get_my_orders.py        # GET /orders/my -> Student order history (UserOrdersIndex)
│   ├── get_order.py            # GET /orders/{id} -> Live status polling
│   ├── list_orders.py          # GET /orders?status= -> Staff dashboard (StatusOrdersIndex)
│   ├── update_status.py        # PATCH /orders/{id}/status -> Lifecycle + SNS Ready alert
│   ├── post_confirmation.py    # Cognito trigger: auto-adds new signups to 'Student' group
│   ├── seed_data.py            # Populates MenuItems table with 9 sample canteen items
│   └── sample-menu.json        # Sample menu dataset
└── frontend/                   # Plain HTML / CSS / JS app (hosted on Amazon S3)
    ├── index.html
    ├── styles.css
    ├── config.js               # Switch between Demo Mode and AWS Live Mode
    ├── api.js                  # Cognito + API Gateway client & Local Demo simulator
    └── app.js                  # Student, Staff, and Admin UI controllers
```

---

## Architecture & Endpoints

| Method | Endpoint | Lambda Handler | Allowed Cognito Group(s) |
| :--- | :--- | :--- | :--- |
| `GET` | `/menu` | `get_menu.py` | Student, Staff, Admin |
| `POST / PUT / DELETE` | `/menu`, `/menu/{id}` | `manage_menu.py` | Admin |
| `POST` | `/menu/upload-url` | `get_upload_url.py` | Admin |
| `POST` | `/orders` | `place_order.py` | Student |
| `GET` | `/orders/my` | `get_my_orders.py` | Student |
| `GET` | `/orders/{id}` | `get_order.py` | Student (own), Staff, Admin |
| `GET` | `/orders?status=` | `list_orders.py` | Staff, Admin |
| `PATCH` | `/orders/{id}/status` | `update_status.py` | Staff |

### DynamoDB Tables
1. **`MenuItems`** — Partition key: `itemId` (`name`, `category`, `price`, `isAvailable`, `imageUrl`)
2. **`Orders`** — Partition key: `orderId` (`userId`, `tokenNo`, `items`, `totalAmount`, `status`, `paymentMode`, `createdAt`, `updatedAt`)
   - **GSI 1 (`UserOrdersIndex`)**: `userId` (PK) + `createdAt` (SK)
   - **GSI 2 (`StatusOrdersIndex`)**: `status` (PK) + `createdAt` (SK)

---

## Option 1: Preview Locally Right Now (No AWS Required)

1. Open `frontend/index.html` directly in Chrome/Edge, **or** run in PowerShell:
   ```powershell
   .\preview-local.ps1 -Port 8080
   ```
   Then open `http://localhost:8080`.
2. Use the **Quick Demo Preview** buttons (`Enter as Student`, `Enter as Canteen Staff`, `Enter as Admin`) to test:
   - Adding food items to cart & placing an order (`#A001`)
   - Watching the simulated **Amazon SNS** alert log fire `"New Order #A001"`
   - Switching to **Canteen Staff**, marking `#A001` as `Preparing` → `Ready`
   - Watching SNS fire `"Order #A001 is READY!"`
   - Switching to **Admin** to manage menu items and inspect the Sales Summary

---

## Option 2: Deploy Live to AWS (`ap-south-1` Mumbai)

### Prerequisites on Your Machine
1. An **AWS Account** (with a `$1` AWS Budgets alert and an IAM admin user).
2. Install **AWS CLI v2**, **AWS SAM CLI**, and **Python 3.12**.
3. Run `aws configure` with your IAM user's Access Key, Secret Key, and region `ap-south-1`.

### One-Command Automated Deploy
From the project root in PowerShell:
```powershell
.\deploy.ps1 -StaffEmail "your-staff-email@gmail.com" -StudentEmail "your-student-email@gmail.com"
```
This script:
1. Builds and deploys [`template.yaml`](template.yaml) via `sam build` & `sam deploy`.
2. Writes your real `API_BASE_URL`, `COGNITO_USER_POOL_ID`, and `COGNITO_CLIENT_ID` into [`frontend/config.js`](frontend/config.js).
3. Seeds the `MenuItems` table via [`backend/seed_data.py`](backend/seed_data.py).
4. Uploads `frontend/` to the S3 Static Website bucket.

### Post-Deploy Setup (2 Minutes)
1. **Confirm SNS Emails**: Open the confirmation emails sent by AWS SNS to your staff & student email addresses and click **Confirm subscription**.
2. **Create Staff & Admin Users in Cognito**:
   - Students can sign up directly in the web app (`Sign Up` tab -> `Verify Email` tab); the `canteen-post-confirmation` Lambda automatically places them in the `Student` group.
   - To create **Staff** and **Admin** accounts, go to **AWS Console → Amazon Cognito → `CollegeCanteenUsers` → Users → Create user**, then add them to the `Staff` or `Admin` group.

---

## Viva / Live Demo Script

1. Open the S3 static website URL (`WebsiteUrl` output).
2. Log in as a **Student**, add Masala Dosa & Cold Coffee to cart, and click **Place Order** → receive token `#A001`.
3. Show the **Staff email** notification arriving via **Amazon SNS**.
4. Log in as **Staff** in another browser tab/window, click **Start Preparing**, then **Mark Ready**.
5. Show the **Student email** `"Your Canteen Order #A001 is Ready!"` arriving via **SNS** and the student's live status tracker turning **READY**.
6. Open the **AWS Console** to show:
   - **DynamoDB → `Orders`** item with `status = READY`
   - **CloudWatch → Log groups → `/aws/lambda/canteen-place-order`** execution logs
   - **API Gateway → `CollegeCanteenApi` → Stages (`prod`)** and Cognito Authorizer

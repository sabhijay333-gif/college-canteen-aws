// Configuration for the College Canteen Web App.
// After deploying template.yaml to AWS, replace the placeholder strings below
// with your CloudFormation / SAM stack Outputs, then upload frontend/ to S3.

window.CANTEEN_CONFIG = {
  // "AUTO" uses Local Demo Mode while placeholders are unchanged,
  // and switches to live AWS Cognito + API Gateway once configured.
  // You can also force "DEMO" or "AWS".
  MODE: "AUTO",
  REGION: "ap-south-1",
  API_BASE_URL: "https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com/prod",
  COGNITO_USER_POOL_ID: "ap-south-1_YOURPOOLID",
  COGNITO_CLIENT_ID: "YOUR_COGNITO_APP_CLIENT_ID",
  POLL_INTERVAL_MS: 5000
};

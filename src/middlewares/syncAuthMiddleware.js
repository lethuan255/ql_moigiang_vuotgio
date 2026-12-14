/**
 * Admin Authentication Middleware for Sync Endpoints
 * Protects sync endpoints - restricts access to admin users only
 */

/**
 * Middleware to check if user is authenticated and has admin privileges
 * Uses session-based authentication
 */
const requireAdmin = (req, res, next) => {
    try {
        const userId = req.session?.userId || req.user?.userId;
        const role = req.session?.role || req.user?.role;

        // Check if user is logged in
        if (!userId || !role) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized - Authentication required",
            });
        }

        // Enforce strict ADMIN role for all sync endpoints
        if (role !== "ADMIN") {
            return res.status(403).json({
                success: false,
                message: "Forbidden - Admin access required",
            });
        }

        next();
    } catch (error) {
        console.error("Admin middleware error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error during authentication",
        });
    }
};

/**
 * Alternative: API Key based authentication (commented out)
 * Uncomment if you want to use API key instead of session-based auth
 */
/*
const requireApiKey = (req, res, next) => {
  const apiKey = req.headers['x-api-key'] || req.query.api_key;
  const validApiKey = process.env.SYNC_API_KEY || 'your-secret-api-key';

  if (!apiKey || apiKey !== validApiKey) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or missing API key'
    });
  }

  next();
};
*/

module.exports = {
    requireAdmin,
    // requireApiKey, // Uncomment if using API key
};

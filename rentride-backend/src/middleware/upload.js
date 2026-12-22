const multer=require('multer')
module.exports=multer({storage:multer.memoryStorage(),limits:{files:1,fileSize:5*1024*1024}})

const mongoose=require('mongoose');
const User=mongoose.model('User',new mongoose.Schema({username:{type:String,unique:true,required:true},hash:String,games:{type:Number,default:0},wins:{type:Number,default:0},save:String},{timestamps:true}));
const Match=mongoose.model('Match',new mongoose.Schema({players:[String],winner:String},{timestamps:true}));
module.exports={
  connect:uri=>mongoose.connect(uri),
  find:username=>User.findOne({username}).lean(),
  create:(username,hash)=>User.create({username,hash}),
  setSave:(username,save)=>User.updateOne({username},{save}),
  async record(players,winner){
    await Match.create({players,winner});
    await User.updateMany({username:{$in:players}},{$inc:{games:1}});
    await User.updateOne({username:winner},{$inc:{wins:1}});
  }
};
